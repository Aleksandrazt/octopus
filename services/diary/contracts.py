"""
Контракты хранения, нужные сценариям Diary
"""

from collections.abc import Sequence
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.diary.schema.entry import (
    CreateEntry,
    EntryFilter,
    PhotoSlot,
    UpdateEntry,
    UpdatePhoto,
)


class PhotoData(Protocol):
    """
    Метаданные фотографии независимо от способа хранения
    """

    id_: UUID
    entry_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
    created_at: datetime


class EntryData(Protocol):
    """
    Поля записи дневника независимо от способа хранения
    """

    id_: UUID
    entry_date: date
    title: str | None
    text: str | None
    photos: Sequence[PhotoData]
    created_at: datetime
    updated_at: datetime


class Entries(CrudStore[EntryData, CreateEntry, UpdateEntry, EntryFilter], Protocol):
    """
    Операции хранения записей дневника
    """

    async def exists(self, entry_id: UUID) -> bool:
        """
        Проверяет наличие записи и блокирует её
        """
        ...


class Photos(Protocol):
    """
    Операции хранения метаданных фотографий
    """

    async def create(self, record: PhotoSlot) -> PhotoData:
        """
        Сохраняет фотографию
        """
        ...

    async def get(self, record_id: UUID) -> PhotoData | None:
        """
        Читает фотографию
        """
        ...

    async def update(self, record_id: UUID, record: UpdatePhoto) -> PhotoData | None:
        """
        Обновляет подпись и место фотографии
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет фотографии
        """
        ...

    async def next_position(self, entry_id: UUID) -> int:
        """
        Возвращает место для новой фотографии записи
        """
        ...

    async def ids_for_entries(self, entry_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает фотографии записей
        """
        ...
