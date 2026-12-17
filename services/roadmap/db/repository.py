"""
Операции с частями, разделами, пунктами плана и картой этапов в PostgreSQL
"""

from collections.abc import Sequence
from typing import ClassVar, Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import delete, func, insert, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.repository import Repository
from services.roadmap.contracts import RoadmapStores
from services.roadmap.models.plan import Item, Part, Section, Stage
from services.roadmap.parser import ParsedStage
from services.roadmap.schema import (
    CreateItem,
    CreatePart,
    CreateSection,
    UpdateItem,
    UpdatePart,
    UpdateSection,
)

POSITION: Final = "position"
# Ключ рекомендательной блокировки переноса планов из документа
IMPORT_LOCK_KEY: Final = "roadmap.import"


class OrderedRepository[EntityT: Part | Section | Item, CreateT: BaseModel, UpdateT: BaseModel](
    Repository[EntityT, UUID, CreateT, UpdateT, BaseModel]
):
    """
    Записи с порядком внутри родителя; наследник задаёт поле родителя или None
    """

    parent: ClassVar[str | None] = None

    def _siblings_of(self, parent_id: UUID | None):
        """
        Условие отбора записей того же родителя
        """
        if self.parent is None:
            return true()
        return getattr(self.table, self.parent) == parent_id

    def _parent_id(self, entity: EntityT) -> UUID | None:
        """
        Родитель записи
        """
        return getattr(entity, self.parent) if self.parent else None

    async def all(self) -> list[EntityT]:
        """
        Все записи по порядку
        """
        statement = select(self.table).order_by(self.table.position, self.table.created_at)
        return list(await self._session.scalars(statement))

    @override
    async def create(self, record: CreateT) -> EntityT:
        """
        Добавить запись после последней у того же родителя
        """
        values = record.model_dump()
        parent_id = values.get(self.parent) if self.parent else None
        last = await self._session.scalar(
            select(func.max(self.table.position)).where(self._siblings_of(parent_id))
        )
        entity = self.table(**values, position=0 if last is None else last + 1)
        self._session.add(entity)
        await self._session.flush()
        return entity

    @override
    async def update(self, record_id: UUID, record: UpdateT) -> EntityT | None:
        """
        Изменить поля; при смене родителя или position поставить запись на новое место
        """
        entity = await self._session.get(self.table, record_id, with_for_update=True)
        if entity is None:
            return None
        values = record.model_dump(exclude_unset=True)
        index = values.pop(POSITION, None)
        current = self._parent_id(entity)
        target = values.pop(self.parent, current) if self.parent else None
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None or target != current:
            await self._place(entity, target, index)
        await self._session.flush()
        return entity

    async def _place(self, entity: EntityT, parent_id: UUID | None, index: int | None) -> None:
        """
        Вставить запись среди соседей на index или в конец и пронумеровать их подряд
        """
        statement = (
            select(self.table)
            .where(self._siblings_of(parent_id), self._primary_key != entity.id_)
            .order_by(self.table.position, self.table.created_at)
            .with_for_update()
        )
        siblings = list(await self._session.scalars(statement))
        siblings.insert(len(siblings) if index is None else min(index, len(siblings)), entity)
        if self.parent:
            setattr(entity, self.parent, parent_id)
        for position, sibling in enumerate(siblings):
            if sibling.position != position:
                sibling.position = position

    async def delete(self, record_id: UUID) -> bool:
        """
        Удалить запись; вложенные записи удаляет каскад внешних ключей
        """
        return await self.delete_many([record_id]) > 0


class PartRepository(OrderedRepository[Part, CreatePart, UpdatePart]):
    """
    Репозиторий частей плана
    """

    table = Part

    async def lock_import(self) -> None:
        """
        Взять рекомендательную блокировку переноса до конца транзакции
        """
        await self._session.execute(
            select(func.pg_advisory_xact_lock(func.hashtext(IMPORT_LOCK_KEY)))
        )


class SectionRepository(OrderedRepository[Section, CreateSection, UpdateSection]):
    """
    Репозиторий разделов плана
    """

    table = Section
    parent = "part_id"


class ItemRepository(OrderedRepository[Item, CreateItem, UpdateItem]):
    """
    Репозиторий пунктов плана
    """

    table = Item
    parent = "section_id"


class StageRepository:
    """
    Репозиторий карты этапов
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии
        """
        self._session = session

    async def all(self) -> list[Stage]:
        """
        Этапы по порядку
        """
        return list(await self._session.scalars(select(Stage).order_by(Stage.position)))

    async def replace(self, stages: Sequence[ParsedStage]) -> None:
        """
        Заменить карту этапов
        """
        await self._session.execute(delete(Stage))
        if stages:
            rows = [
                {"title": s.title, "status": s.status, "result": s.result, "position": index}
                for index, s in enumerate(stages)
            ]
            await self._session.execute(insert(Stage), rows)


def roadmap_stores(session: AsyncSession) -> RoadmapStores:
    """
    Репозитории Roadmap в одной сессии
    """
    return RoadmapStores(
        parts=PartRepository(session),
        sections=SectionRepository(session),
        items=ItemRepository(session),
        stages=StageRepository(session),
    )
