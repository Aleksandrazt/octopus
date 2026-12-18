"""
Сценарии плана дня: сборка дня из источников, дела и регулярные дела
"""

import asyncio
import logging
from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime
from typing import Final
from uuid import UUID
from zoneinfo import ZoneInfo

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.planner.contracts import (
    MALFORMED_ANSWER_ERRORS,
    Account,
    AccountSource,
    CalendarDay,
    CalendarSnapshot,
    CalendarSource,
    CalendarUnavailableError,
    PlanItemData,
    PlannerStores,
    RoutineData,
    SourceFailure,
    SourceUnavailableError,
    SuggestionGroup,
    Suggestions,
    SuggestionSource,
    TemplateData,
)
from services.planner.enums import PlanSource
from services.planner.recurrence import occurs_on
from services.planner.schema.plan import (
    CreatePlanItem,
    CreateRoutine,
    CreateTemplate,
    UpdatePlanItem,
    UpdateRoutine,
)

logger = logging.getLogger(__name__)

ERROR_CALENDAR_SLOW: Final = "iCloud отвечает слишком долго, попробуй обновить позже"
ERROR_SOURCE_SLOW: Final = "Раздел не ответил вовремя"
ERROR_SOURCE_MALFORMED: Final = "Раздел прислал непонятный ответ"
# Источники, которые ставят одно дело на день: повтор запроса возвращает уже созданное
ONCE_PER_DAY_SOURCES: Final = frozenset({PlanSource.DIARY})


class PlannerService[Session]:
    """
    Собирает день из своих дел, повторений регулярных дел и событий календаря
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PlannerStores],
        calendar: "CalendarDays[Session]",
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, события календаря по дням и источник даты
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._calendar = calendar
        self._today = today

    async def day(self, day: date, zone: ZoneInfo) -> tuple[Sequence[PlanItemData], CalendarDay]:
        """
        Вернуть дела дня и события календаря; сбой календаря не мешает показать дела
        """
        async with asyncio.TaskGroup() as group:
            items = group.create_task(self._items_of(day))
            calendar = group.create_task(self._calendar.day(day, zone))
        return items.result(), calendar.result()

    async def sync_calendar(self, day: date, zone: ZoneInfo) -> CalendarDay:
        """
        Заново получить события дня из календаря по просьбе пользователя
        """
        return await self._calendar.day(day, zone, fresh=True)

    async def add_item(self, record: CreatePlanItem) -> tuple[UUID, bool]:
        """
        Добавить дело в конец дня; вернуть его идентификатор и признак, что оно создано сейчас

        Напоминание дневника с той же ссылкой в этот день не дублируется: например,
        вторая тренировка за день не ставит второе напоминание о крепатуре.
        """
        async with self._stores() as stores:
            if record.source in ONCE_PER_DAY_SOURCES and record.source_ref is not None:
                return await stores.items.create_once(record)
            return (await stores.items.create(record)).id_, True

    async def update_item(self, item_id: UUID, record: UpdatePlanItem) -> bool:
        """
        Изменить дело; перенос повторения на другой день убирает его из исходного дня
        """
        async with self._stores() as stores:
            item = await stores.items.get(item_id)
            if item is None:
                return False
            moved = "day" in record.model_fields_set and record.day != item.day
            if moved and item.routine_id is not None:
                await stores.routines.skip(item.routine_id, item.day)
                await stores.items.detach(item_id)
            if moved and "position" not in record.model_fields_set:
                # Позиция из старого дня может совпасть с чужой в новом: ставим дело в конец
                position = await stores.items.next_position(record.day)
                record = record.model_copy(update={"position": position})
            await stores.items.update(item_id, record)
            return True

    async def delete_item(self, item_id: UUID) -> bool:
        """
        Удалить дело; удалённое повторение регулярного дела больше не появится в этом дне
        """
        async with self._stores() as stores:
            item = await stores.items.get(item_id)
            if item is None:
                return False
            if item.routine_id is not None:
                await stores.routines.skip(item.routine_id, item.day)
            await stores.items.delete(item_id)
            return True

    async def routines(self) -> Sequence[RoutineData]:
        """
        Вернуть все регулярные дела
        """
        async with self._stores() as stores:
            return await stores.routines.all()

    async def get_routine(self, routine_id: UUID) -> RoutineData | None:
        """
        Прочитать регулярное дело
        """
        async with self._stores() as stores:
            return await stores.routines.get(routine_id)

    async def add_routine(self, record: CreateRoutine) -> UUID:
        """
        Создать регулярное дело; без даты начала расписание идёт с сегодняшнего дня
        """
        if record.start_date is None:
            record = record.model_copy(update={"start_date": self._today()})
        async with self._stores() as stores:
            return (await stores.routines.create(record)).id_

    async def update_routine(self, routine_id: UUID, record: UpdateRoutine) -> bool:
        """
        Изменить регулярное дело; невыполненные повторения с сегодняшнего дня пересоздаются
        """
        async with self._stores() as stores:
            if await stores.routines.update(routine_id, record) is None:
                return False
            await stores.items.drop_upcoming(routine_id, self._today())
            return True

    async def delete_routine(self, routine_id: UUID) -> bool:
        """
        Удалить регулярное дело с невыполненными повторениями; прошлые сделанные остаются
        """
        async with self._stores() as stores:
            await stores.items.drop_upcoming(routine_id, self._today())
            return await stores.routines.delete(routine_id)

    async def templates(self) -> Sequence[TemplateData]:
        """
        Вернуть свои заготовки дел
        """
        async with self._stores() as stores:
            return await stores.templates.all()

    async def add_template(self, record: CreateTemplate) -> UUID:
        """
        Сохранить свою заготовку дела
        """
        async with self._stores() as stores:
            return (await stores.templates.create(record)).id_

    async def delete_template(self, template_id: UUID) -> bool:
        """
        Удалить заготовку; добавленные из неё дела остаются
        """
        async with self._stores() as stores:
            return await stores.templates.delete(template_id)

    async def _items_of(self, day: date) -> Sequence[PlanItemData]:
        """
        Дополнить день повторениями регулярных дел и вернуть его дела
        """
        async with self._stores() as stores:
            scheduled = await stores.routines.scheduled_on(day)
            await stores.items.add_occurrences(day, [r for r in scheduled if occurs_on(r, day)])
            return await stores.items.for_day(day)


class CalendarDays[Session]:
    """
    События дня из календаря Apple: первое открытие дня запрашивает календарь и сохраняет
    ответ, дальше день читается из базы до ручной синхронизации
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PlannerStores],
        accounts: AccountSource,
        calendar: CalendarSource,
        budget: float,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """
        Сохранить хранилище, учётную запись, календарь с бюджетом ответа и часы
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._accounts = accounts
        self._calendar = calendar
        self._budget = budget
        self._now = now

    async def day(self, day: date, zone: ZoneInfo, *, fresh: bool = False) -> CalendarDay:
        """
        События дня с состоянием подключения вместо исключения; fresh запрашивает календарь
        заново, а при сбое оставляет прошлые события с описанием ошибки
        """
        try:
            account = await self._accounts.account()
        except CalendarUnavailableError as error:
            return CalendarDay(connected=True, error=str(error))
        if account is None:
            return CalendarDay(connected=False)
        async with self._stores() as stores:
            saved = await stores.calendar.get(account.user, day, zone.key)
        if saved is not None and not fresh:
            return CalendarDay(connected=True, events=saved.events, synced_at=saved.synced_at)
        try:
            snapshot = await self._fetch(account, day, zone, fresh=fresh)
        except CalendarUnavailableError as error:
            return CalendarDay(
                connected=True,
                error=str(error),
                events=saved.events if saved else (),
                synced_at=saved.synced_at if saved else None,
            )
        async with self._stores() as stores:
            await stores.calendar.save(account.user, day, zone.key, snapshot)
        return CalendarDay(connected=True, events=snapshot.events, synced_at=snapshot.synced_at)

    async def _fetch(
        self, account: Account, day: date, zone: ZoneInfo, *, fresh: bool
    ) -> CalendarSnapshot:
        """
        Запросить календарь в пределах бюджета; медленный iCloud считается сбоем
        """
        try:
            async with asyncio.timeout(self._budget):
                events = await self._calendar.events(account, day, zone, fresh=fresh)
        except TimeoutError:
            raise CalendarUnavailableError(ERROR_CALENDAR_SLOW) from None
        return CalendarSnapshot(events=events, synced_at=self._now())


class SuggestionService:
    """
    Опрашивает подключённые разделы и собирает готовые дела для конструктора дня
    """

    def __init__(self, sources: Sequence[SuggestionSource], budget: float) -> None:
        """
        Запомнить источники подсказок в порядке показа и бюджет ответа одного источника
        """
        self._sources = sources
        self._budget = budget

    async def collect(self) -> Suggestions:
        """
        Собрать подсказки всех источников; неответивший источник попадает в сбои
        """
        async with asyncio.TaskGroup() as group:
            tasks = [group.create_task(self._ask(source)) for source in self._sources]
        answers = [task.result() for task in tasks]
        groups = [group for answer in answers if isinstance(answer, list) for group in answer]
        failures = [answer for answer in answers if isinstance(answer, SourceFailure)]
        return Suggestions(groups=groups, failures=failures)

    async def _ask(self, source: SuggestionSource) -> list[SuggestionGroup] | SourceFailure:
        """
        Запросить один источник, переведя его сбой или молчание в описание
        """
        try:
            async with asyncio.timeout(self._budget):
                return [group for group in await source.suggestions() if group.items]
        except TimeoutError:
            return SourceFailure(source=source.name, error=ERROR_SOURCE_SLOW)
        except SourceUnavailableError as error:
            return SourceFailure(source=source.name, error=str(error))
        except MALFORMED_ANSWER_ERRORS:
            logger.exception("Источник подсказок %s прислал непонятный ответ", source.name)
            return SourceFailure(source=source.name, error=ERROR_SOURCE_MALFORMED)
