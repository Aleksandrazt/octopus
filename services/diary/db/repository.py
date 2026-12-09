"""
Операции с записями и фотографиями дневника в PostgreSQL
"""

from collections.abc import Sequence
from typing import override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, func, select

from services.common.db.repository import Repository
from services.diary.models.entry import DiaryEntry, DiaryPhoto
from services.diary.schema.entry import (
    CreateEntry,
    EntryFilter,
    PhotoSlot,
    UpdateEntry,
    UpdatePhoto,
)


class EntryRepository(Repository[DiaryEntry, UUID, CreateEntry, UpdateEntry, EntryFilter]):
    """
    Репозиторий записей дневника
    """

    table = DiaryEntry

    async def exists(self, entry_id: UUID) -> bool:
        """
        Проверить наличие записи и заблокировать её до конца транзакции
        """
        statement = select(self.table.id_).where(self.table.id_ == entry_id).with_for_update()
        return await self._session.scalar(statement) is not None

    @override
    def _apply_filters(
        self, statement: Select[DiaryEntry], filters: EntryFilter
    ) -> Select[DiaryEntry]:
        """
        Ограничить записи диапазоном дат
        """
        if filters.date_from is not None:
            statement = statement.where(self.table.entry_date >= filters.date_from)
        if filters.date_to is not None:
            statement = statement.where(self.table.entry_date <= filters.date_to)
        return statement


class PhotoRepository(Repository[DiaryPhoto, UUID, PhotoSlot, UpdatePhoto, BaseModel]):
    """
    Репозиторий метаданных фотографий
    """

    table = DiaryPhoto

    async def next_position(self, entry_id: UUID) -> int:
        """
        Вернуть место после последней фотографии записи
        """
        statement = select(func.coalesce(func.max(self.table.position) + 1, 0)).where(
            self.table.entry_id == entry_id
        )
        return await self._session.scalar(statement) or 0

    async def ids_for_entries(self, entry_ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть UUID фотографий указанных записей
        """
        if not entry_ids:
            return []
        statement = select(self.table.id_).where(self.table.entry_id.in_(entry_ids))
        return list(await self._session.scalars(statement))
