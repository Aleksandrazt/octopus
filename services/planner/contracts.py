"""
Контракты хранения и внешних источников, нужные сценариям Planner
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time
from typing import Final, Protocol
from uuid import UUID
from zoneinfo import ZoneInfo

from services.planner.enums import Frequency, PlanSource
from services.planner.schema.plan import (
    CreatePlanItem,
    CreateRoutine,
    CreateTemplate,
    UpdatePlanItem,
    UpdateRoutine,
)


class CalendarUnavailableError(Exception):
    """
    Календарь не ответил или отклонил запрос; текст безопасен для показа
    """


class SourceUnavailableError(Exception):
    """
    Раздел-источник подсказок не ответил
    """


# Ошибки разбора ответа источника подсказок: раздел прислал не то, что обещал
MALFORMED_ANSWER_ERRORS: Final = (KeyError, TypeError, ValueError, AttributeError)


class PlanItemData(Protocol):
    """
    Поля дела на день независимо от способа хранения
    """

    id_: UUID
    day: date
    title: str
    notes: str | None
    start_time: time | None
    end_time: time | None
    done: bool
    position: int
    source: PlanSource
    source_ref: str | None
    routine_id: UUID | None
    created_at: datetime
    updated_at: datetime


class RoutineData(Protocol):
    """
    Поля регулярного дела независимо от способа хранения
    """

    id_: UUID
    title: str
    notes: str | None
    start_time: time | None
    end_time: time | None
    frequency: Frequency
    every: int
    weekdays: Sequence[int]
    start_date: date
    end_date: date | None
    created_at: datetime
    updated_at: datetime


class PlanItems(Protocol):
    """
    Операции хранения дел на день
    """

    async def for_day(self, day: date) -> Sequence[PlanItemData]:
        """
        Возвращает дела дня
        """
        ...

    async def get(self, item_id: UUID) -> PlanItemData | None:
        """
        Читает дело
        """
        ...

    async def create(self, record: CreatePlanItem) -> PlanItemData:
        """
        Добавляет дело в конец дня
        """
        ...

    async def create_once(self, record: CreatePlanItem) -> tuple[UUID, bool]:
        """
        Добавляет напоминание дневника, если в этот день его с той же ссылкой ещё нет;
        возвращает идентификатор и признак, что дело создано сейчас
        """
        ...

    async def update(self, item_id: UUID, record: UpdatePlanItem) -> PlanItemData | None:
        """
        Меняет переданные поля дела
        """
        ...

    async def next_position(self, day: date) -> int:
        """
        Возвращает позицию после последнего дела дня
        """
        ...

    async def detach(self, item_id: UUID) -> None:
        """
        Отвязывает дело от регулярного, превращая его в обычное
        """
        ...

    async def delete(self, item_id: UUID) -> None:
        """
        Удаляет дело
        """
        ...

    async def add_occurrences(self, day: date, routines: Sequence[RoutineData]) -> None:
        """
        Добавляет в день недостающие повторения регулярных дел
        """
        ...

    async def drop_upcoming(self, routine_id: UUID, since: date) -> None:
        """
        Удаляет невыполненные повторения регулярного дела начиная с дня since
        """
        ...


class Routines(Protocol):
    """
    Операции хранения регулярных дел
    """

    async def all(self) -> Sequence[RoutineData]:
        """
        Возвращает все регулярные дела
        """
        ...

    async def get(self, routine_id: UUID) -> RoutineData | None:
        """
        Читает регулярное дело
        """
        ...

    async def create(self, record: CreateRoutine) -> RoutineData:
        """
        Создаёт регулярное дело
        """
        ...

    async def update(self, routine_id: UUID, record: UpdateRoutine) -> RoutineData | None:
        """
        Меняет переданные поля регулярного дела
        """
        ...

    async def delete(self, routine_id: UUID) -> bool:
        """
        Удаляет регулярное дело и сообщает, было ли оно
        """
        ...

    async def scheduled_on(self, day: date) -> Sequence[RoutineData]:
        """
        Возвращает дела, чьё расписание охватывает день и которые из него не убирали
        """
        ...

    async def skip(self, routine_id: UUID, day: date) -> None:
        """
        Запоминает, что повторение убрано из дня
        """
        ...


class TemplateData(Protocol):
    """
    Поля своей заготовки независимо от способа хранения
    """

    id_: UUID
    title: str
    notes: str | None
    start_time: time | None
    end_time: time | None


class Templates(Protocol):
    """
    Операции хранения своих заготовок
    """

    async def all(self) -> Sequence[TemplateData]:
        """
        Возвращает все заготовки
        """
        ...

    async def create(self, record: CreateTemplate) -> TemplateData:
        """
        Создаёт заготовку
        """
        ...

    async def delete(self, template_id: UUID) -> bool:
        """
        Удаляет заготовку и сообщает, была ли она
        """
        ...


@dataclass(frozen=True, slots=True)
class CalendarEvent:
    """
    Событие календаря; у события на весь день start и end равны None
    """

    uid: str
    title: str
    calendar: str | None
    location: str | None
    all_day: bool
    start: datetime | None
    end: datetime | None


@dataclass(frozen=True, slots=True)
class CalendarDay:
    """
    События дня, состояние подключения календаря и время последней синхронизации
    """

    connected: bool
    error: str | None = None
    events: Sequence[CalendarEvent] = ()
    synced_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class Account:
    """
    Apple ID и пароль приложения
    """

    user: str
    password: str = field(repr=False)


class AccountSource(Protocol):
    """
    Откуда план дня берёт учётную запись календаря
    """

    async def account(self) -> Account | None:
        """
        Возвращает учётную запись или None, если календарь не подключён

        При недоступном хранилище учётных данных — CalendarUnavailableError.
        """
        ...


class CalendarSource(Protocol):
    """
    Календарь, из которого план дня берёт события
    """

    async def events(
        self, account: Account, day: date, zone: ZoneInfo, *, fresh: bool = False
    ) -> Sequence[CalendarEvent]:
        """
        Возвращает события дня в часовом поясе zone; fresh заново находит календари

        При сбое — CalendarUnavailableError.
        """
        ...


@dataclass(frozen=True, slots=True)
class CalendarSnapshot:
    """
    Сохранённые события дня и время, когда их получили из календаря
    """

    events: Sequence[CalendarEvent]
    synced_at: datetime


class CalendarSnapshots(Protocol):
    """
    Хранение событий дня, чтобы не запрашивать календарь при каждом открытии дня
    """

    async def get(self, account: str, day: date, zone: str) -> CalendarSnapshot | None:
        """
        Возвращает сохранённые события дня учётной записи в часовом поясе
        """
        ...

    async def save(self, account: str, day: date, zone: str, snapshot: CalendarSnapshot) -> None:
        """
        Сохраняет или заменяет события дня
        """
        ...


@dataclass(frozen=True, slots=True)
class PlannerStores:
    """
    Репозитории Planner одной транзакции
    """

    items: PlanItems
    routines: Routines
    templates: Templates
    calendar: CalendarSnapshots


@dataclass(frozen=True, slots=True)
class Suggestion:
    """
    Готовое дело из другого раздела
    """

    title: str
    source: PlanSource
    source_ref: str
    hint: str | None = None


@dataclass(frozen=True, slots=True)
class SuggestionGroup:
    """
    Подсказки одного вида
    """

    key: str
    title: str
    items: Sequence[Suggestion]


@dataclass(frozen=True, slots=True)
class SourceFailure:
    """
    Источник подсказок, который не ответил, и причина
    """

    source: str
    error: str


@dataclass(frozen=True, slots=True)
class Suggestions:
    """
    Подсказки всех источников и сбои тех, что не ответили
    """

    groups: Sequence[SuggestionGroup] = ()
    failures: Sequence[SourceFailure] = field(default_factory=tuple)


class SuggestionSource(Protocol):
    """
    Раздел, из которого конструктор дня предлагает готовые дела
    """

    name: str

    async def suggestions(self) -> Sequence[SuggestionGroup]:
        """
        Возвращает группы подсказок; при сбое — SourceUnavailableError
        """
        ...
