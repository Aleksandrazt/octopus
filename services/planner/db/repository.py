"""
Операции с делами на день, регулярными делами, заготовками и событиями календаря в PostgreSQL
"""

from collections.abc import Mapping, Sequence
from datetime import date, datetime
from typing import override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import ColumnElement, delete, exists, func, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.repository import Repository
from services.planner.contracts import CalendarEvent, CalendarSnapshot, RoutineData
from services.planner.enums import PlanSource
from services.planner.models.plan import (
    DIARY_REMINDER_WHERE,
    CalendarDaySnapshot,
    PlanItem,
    Routine,
    RoutineSkip,
    Template,
)
from services.planner.schema.plan import (
    CreatePlanItem,
    CreateRoutine,
    CreateTemplate,
    UpdatePlanItem,
    UpdateRoutine,
)


class PlanItemRepository(Repository[PlanItem, UUID, CreatePlanItem, UpdatePlanItem, BaseModel]):
    """
    Репозиторий дел на день
    """

    table = PlanItem

    async def for_day(self, day: date) -> list[PlanItem]:
        """
        Дела дня: сначала по времени начала, дела без времени — в своём порядке в конце
        """
        statement = (
            select(PlanItem)
            .where(PlanItem.day == day)
            .order_by(
                PlanItem.start_time.asc().nulls_last(), PlanItem.position, PlanItem.created_at
            )
        )
        return list(await self._session.scalars(statement))

    @override
    async def create(self, record: CreatePlanItem) -> PlanItem:
        """
        Добавить дело после последнего дела того же дня
        """
        entity = PlanItem(**record.model_dump(), position=await self.next_position(record.day))
        self._session.add(entity)
        await self._session.flush()
        return entity

    async def create_once(self, record: CreatePlanItem) -> tuple[UUID, bool]:
        """
        Добавить напоминание дневника или вернуть уже созданное в этот день с той же ссылкой;
        второй элемент — создано ли дело сейчас

        Уникальный индекс решает гонку двух одновременных запросов: вставит только один.
        """
        position = await self.next_position(record.day)
        statement = (
            insert(PlanItem)
            .values(**record.model_dump(), position=position)
            .on_conflict_do_nothing(
                index_elements=[PlanItem.day, PlanItem.source_ref],
                index_where=text(DIARY_REMINDER_WHERE),
            )
            .returning(PlanItem.id_)
        )
        created = await self._session.scalar(statement)
        if created is not None:
            return created, True
        existing = await self._session.scalar(
            select(PlanItem.id_).where(
                PlanItem.day == record.day,
                PlanItem.source == record.source,
                PlanItem.source_ref == record.source_ref,
            )
        )
        if existing is None:
            raise RuntimeError("Напоминание пропало между вставкой и чтением")
        return existing, False

    async def detach(self, item_id: UUID) -> None:
        """
        Отвязать дело от регулярного: дальше его можно переносить как обычное
        """
        await self._session.execute(
            update(PlanItem).where(PlanItem.id_ == item_id).values(routine_id=None)
        )

    async def delete(self, item_id: UUID) -> None:
        """
        Удалить дело
        """
        await self._session.execute(delete(PlanItem).where(PlanItem.id_ == item_id))

    async def add_occurrences(self, day: date, routines: Sequence[RoutineData]) -> None:
        """
        Добавить недостающие повторения; уже созданные в этом дне не дублируются
        """
        if not routines:
            return
        position = await self.next_position(day)
        rows = [
            {
                "day": day,
                "title": routine.title,
                "notes": routine.notes,
                "start_time": routine.start_time,
                "end_time": routine.end_time,
                "position": position + offset,
                "source": PlanSource.ROUTINE,
                "routine_id": routine.id_,
            }
            for offset, routine in enumerate(routines)
        ]
        statement = insert(PlanItem).values(rows)
        await self._session.execute(
            statement.on_conflict_do_nothing(constraint="uq_items_routine_day")
        )

    async def drop_upcoming(self, routine_id: UUID, since: date) -> None:
        """
        Удалить невыполненные повторения начиная с дня since; сделанные остаются в истории
        """
        await self._session.execute(
            delete(PlanItem).where(
                PlanItem.routine_id == routine_id,
                PlanItem.day >= since,
                PlanItem.done.is_(False),
            )
        )

    async def next_position(self, day: date) -> int:
        """
        Позиция после последнего дела дня, чтобы новое или перенесённое дело встало в конец
        """
        last = await self._session.scalar(
            select(func.max(PlanItem.position)).where(PlanItem.day == day)
        )
        return 0 if last is None else last + 1


class RoutineRepository(Repository[Routine, UUID, CreateRoutine, UpdateRoutine, BaseModel]):
    """
    Репозиторий регулярных дел и пропусков их повторений
    """

    table = Routine

    async def all(self) -> list[Routine]:
        """
        Все регулярные дела по названию
        """
        statement = select(Routine).order_by(Routine.title, Routine.id_)
        return list(await self._session.scalars(statement))

    async def delete(self, routine_id: UUID) -> bool:
        """
        Удалить регулярное дело; пропуски удаляются вместе с ним
        """
        statement = delete(Routine).where(Routine.id_ == routine_id).returning(Routine.id_)
        return (await self._session.scalar(statement)) is not None

    async def scheduled_on(self, day: date) -> list[Routine]:
        """
        Регулярные дела, чей срок охватывает день и которые из этого дня не убирали
        """
        statement = select(Routine).where(
            Routine.start_date <= day,
            Routine.end_date.is_(None) | (Routine.end_date >= day),
            ~self._skipped(day),
        )
        return list(await self._session.scalars(statement.order_by(Routine.created_at)))

    async def skip(self, routine_id: UUID, day: date) -> None:
        """
        Запомнить, что повторение убрано из дня; повторный вызов ничего не меняет
        """
        statement = insert(RoutineSkip).values(routine_id=routine_id, day=day)
        await self._session.execute(statement.on_conflict_do_nothing())

    @staticmethod
    def _skipped(day: date) -> ColumnElement[bool]:
        """
        Условие: повторение регулярного дела убрано из дня
        """
        return exists().where(RoutineSkip.routine_id == Routine.id_, RoutineSkip.day == day)


class TemplateRepository(Repository[Template, UUID, CreateTemplate, BaseModel, BaseModel]):
    """
    Репозиторий своих заготовок дел
    """

    table = Template

    async def all(self) -> list[Template]:
        """
        Заготовки по названию
        """
        statement = select(Template).order_by(Template.title, Template.id_)
        return list(await self._session.scalars(statement))

    async def delete(self, template_id: UUID) -> bool:
        """
        Удалить заготовку
        """
        statement = delete(Template).where(Template.id_ == template_id).returning(Template.id_)
        return (await self._session.scalar(statement)) is not None


def event_record(event: CalendarEvent) -> dict[str, object]:
    """
    Событие в виде JSON для хранения
    """
    return {
        "uid": event.uid,
        "title": event.title,
        "calendar": event.calendar,
        "location": event.location,
        "all_day": event.all_day,
        "start": event.start.isoformat() if event.start else None,
        "end": event.end.isoformat() if event.end else None,
    }


def optional_text(value: object) -> str | None:
    """
    Строка из JSON или None
    """
    return None if value is None else str(value)


def optional_moment(value: object) -> datetime | None:
    """
    Момент времени из строки ISO 8601 или None для события на весь день
    """
    return None if value is None else datetime.fromisoformat(str(value))


def stored_event(record: Mapping[str, object]) -> CalendarEvent:
    """
    Событие из сохранённого JSON
    """
    return CalendarEvent(
        uid=str(record["uid"]),
        title=str(record["title"]),
        calendar=optional_text(record["calendar"]),
        location=optional_text(record["location"]),
        all_day=bool(record["all_day"]),
        start=optional_moment(record["start"]),
        end=optional_moment(record["end"]),
    )


class CalendarSnapshotRepository:
    """
    Репозиторий сохранённых событий календаря по дням
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Запомнить сессию транзакции
        """
        self._session = session

    async def get(self, account: str, day: date, zone: str) -> CalendarSnapshot | None:
        """
        События дня учётной записи в часовом поясе, если их уже получали
        """
        row = await self._session.get(CalendarDaySnapshot, (account, day, zone))
        if row is None:
            return None
        return CalendarSnapshot(
            events=[stored_event(record) for record in row.events], synced_at=row.synced_at
        )

    async def save(self, account: str, day: date, zone: str, snapshot: CalendarSnapshot) -> None:
        """
        Сохранить события дня; повторный синк заменяет прошлые
        """
        values = {
            "events": [event_record(event) for event in snapshot.events],
            "synced_at": snapshot.synced_at,
        }
        statement = insert(CalendarDaySnapshot).values(
            account=account, day=day, zone=zone, **values
        )
        await self._session.execute(
            statement.on_conflict_do_update(index_elements=["account", "day", "zone"], set_=values)
        )
