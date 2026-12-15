"""
Операции с позициями трекера и их изображениями в PostgreSQL
"""

from collections.abc import Collection, Sequence
from itertools import batched
from typing import Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, func, select, update
from sqlalchemy.dialects.postgresql import insert

from services.common.db.repository import Repository
from services.common.db.search import contains_text
from services.tracker.enums import TitleKind
from services.tracker.models.item import TrackedImage, TrackedItem
from services.tracker.schema.item import (
    CreateItem,
    CreatorStats,
    ImageSlot,
    ImportedItem,
    ItemFilter,
    UpdateImage,
    UpdateItem,
)

IMPORT_BATCH_SIZE: Final = 1000


class ItemRepository(Repository[TrackedItem, UUID, CreateItem, UpdateItem, ItemFilter]):
    """
    Репозиторий позиций трекера
    """

    table = TrackedItem

    async def import_many(self, records: Sequence[ImportedItem]) -> int:
        """
        Добавить позиции пачками; позиции с уже известным ключом пропускаются

        Пачки нужны из-за предела PostgreSQL на число параметров одного запроса.
        """
        created = 0
        for batch in batched(records, IMPORT_BATCH_SIZE, strict=False):
            statement = (
                insert(self.table)
                .values([record.model_dump() for record in batch])
                .on_conflict_do_nothing(index_elements=[self.table.import_key])
                .returning(self.table.id_)
            )
            created += len((await self._session.scalars(statement)).all())
        return created

    async def creator_stats(self, kinds: Collection[TitleKind] | None) -> list[CreatorStats]:
        """
        Посчитать оценённые работы каждого автора и их среднюю оценку
        """
        statement = (
            select(self.table.creator, func.count(), func.avg(self.table.rating))
            .where(self.table.creator.is_not(None), self.table.rating.is_not(None))
            .group_by(self.table.creator)
        )
        if kinds:
            statement = statement.where(self.table.kind.in_(kinds))
        return [
            CreatorStats(creator=creator, count=count, average=float(average))
            for creator, count, average in await self._session.execute(statement)
        ]

    async def set_diary_entry(self, item_id: UUID, entry_id: UUID | None) -> None:
        """
        Запомнить запись дневника, не трогая время изменения позиции
        """
        await self._session.execute(
            update(self.table)
            .where(self.table.id_ == item_id)
            .values(diary_entry_id=entry_id, updated_at=self.table.updated_at)
        )

    async def diary_entries(self) -> list[UUID]:
        """
        Записи дневника, на которые ссылаются позиции
        """
        statement = select(self.table.diary_entry_id).where(self.table.diary_entry_id.is_not(None))
        return list(await self._session.scalars(statement))

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки на удалённые записи дневника, не трогая время изменения позиций
        """
        if not entry_ids:
            return 0
        result = await self._session.execute(
            update(self.table)
            .where(self.table.diary_entry_id.in_(entry_ids))
            .values(diary_entry_id=None, updated_at=self.table.updated_at)
        )
        return result.rowcount

    @override
    def _apply_filters(
        self, statement: Select[TrackedItem], filters: ItemFilter
    ) -> Select[TrackedItem]:
        """
        Добавить фильтры по видам, статусам, жанру, автору и тексту
        """
        if filters.kind:
            statement = statement.where(self.table.kind.in_(filters.kind))
        if filters.status:
            statement = statement.where(self.table.status.in_(filters.status))
        if filters.genre is not None:
            statement = statement.where(self.table.genres.any(filters.genre))
        if filters.creator is not None:
            statement = statement.where(self.table.creator == filters.creator)
        if filters.search is not None:
            columns = (self.table.title, self.table.creator, self.table.comment)
            statement = statement.where(contains_text(columns, filters.search))
        return statement


class ImageRepository(Repository[TrackedImage, UUID, ImageSlot, UpdateImage, BaseModel]):
    """
    Репозиторий изображений позиций
    """

    table = TrackedImage

    async def next_position(self, item_id: UUID) -> int:
        """
        Место после последнего изображения позиции
        """
        last = await self._session.scalar(
            select(func.max(self.table.position)).where(self.table.item_id == item_id)
        )
        return 0 if last is None else last + 1

    async def ids_for_items(self, item_ids: Sequence[UUID]) -> list[UUID]:
        """
        Идентификаторы изображений позиций: по ним удаляются файлы
        """
        if not item_ids:
            return []
        statement = select(self.table.id_).where(self.table.item_id.in_(item_ids))
        return list(await self._session.scalars(statement))
