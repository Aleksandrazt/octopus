"""
Сценарии ведения дневника и хранения фотографий
"""

import logging
from collections.abc import AsyncIterable, AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import override
from uuid import UUID, uuid4

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.files import ImageFiles, StoredFile, save_then_record
from services.diary.contracts import Entries, EntryData, Photos
from services.diary.schema.entry import (
    CreateEntry,
    EntryFilter,
    PhotoSlot,
    UpdateEntry,
    UpdatePhoto,
)

logger = logging.getLogger(__name__)


class EntryNotFoundError(LookupError):
    """
    Запись дневника не найдена
    """


@dataclass(frozen=True, slots=True)
class PhotoContent:
    """
    Файл фотографии и его MIME-тип
    """

    path: Path
    content_type: str


@dataclass(frozen=True, slots=True)
class DiaryStores:
    """
    Репозитории записей и фотографий одной транзакции
    """

    entries: Entries
    photos: Photos


class DiaryService[Session](
    CrudService[Session, EntryData, CreateEntry, UpdateEntry, EntryFilter, Entries]
):
    """
    Управление записями дневника и согласованное хранение фотографий

    Файл сохраняется до записи метаданных и удаляется, если транзакция не прошла.
    Файлы удалённых записей стираются после подтверждения транзакции.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        entries_factory: Callable[[Session], Entries],
        photos_factory: Callable[[Session], Photos],
        files: ImageFiles,
        max_photo_bytes: int,
    ) -> None:
        """
        Сохранить движок, фабрики репозиториев, хранилище файлов и лимит размера
        """
        super().__init__(engine, entries_factory)
        self._photos_factory = photos_factory
        self._files = files
        self._max_photo_bytes = max_photo_bytes

    @asynccontextmanager
    async def _stores(self) -> AsyncIterator[DiaryStores]:
        """
        Открыть репозитории записей и фотографий в одной транзакции
        """
        async with self._engine.transaction() as session:
            yield DiaryStores(self._repository_factory(session), self._photos_factory(session))

    @override
    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить записи вместе с метаданными и файлами их фотографий
        """
        async with self._stores() as stores:
            photo_ids = await stores.photos.ids_for_entries(record_ids)
            deleted = await stores.entries.delete_many(record_ids)
        await self._files.delete(str(photo_id) for photo_id in photo_ids)
        return deleted

    async def add_photo(
        self, entry_id: UUID, chunks: AsyncIterable[bytes], caption: str | None
    ) -> UUID:
        """
        Сохранить фотографию в конце записи и вернуть её UUID
        """
        photo_id = uuid4()

        async def record(stored: StoredFile) -> None:
            """
            Записать метаданные фотографии в конец существующей записи
            """
            async with self._stores() as stores:
                if not await stores.entries.exists(entry_id):
                    raise EntryNotFoundError(entry_id)
                slot = PhotoSlot(
                    id_=photo_id,
                    entry_id=entry_id,
                    content_type=stored.content_type,
                    size=stored.size,
                    caption=caption,
                    position=await stores.photos.next_position(entry_id),
                )
                await stores.photos.create(slot)

        await save_then_record(self._files, str(photo_id), chunks, self._max_photo_bytes, record)
        return photo_id

    async def photo_content(self, photo_id: UUID) -> PhotoContent | None:
        """
        Найти файл фотографии и его тип
        """
        async with self._stores() as stores:
            photo = await stores.photos.get(photo_id)
        if photo is None:
            return None
        path = self._files.path(str(photo.id_))
        if not path.is_file():
            logger.warning("Файл фотографии %s отсутствует в хранилище", photo_id)
            return None
        return PhotoContent(path=path, content_type=photo.content_type)

    async def update_photo(self, photo_id: UUID, record: UpdatePhoto) -> bool:
        """
        Изменить подпись или место фотографии
        """
        async with self._stores() as stores:
            return await stores.photos.update(photo_id, record) is not None

    async def delete_photo(self, photo_id: UUID) -> bool:
        """
        Удалить метаданные и файл фотографии
        """
        async with self._stores() as stores:
            deleted = await stores.photos.delete_many([photo_id])
        if deleted:
            await self._files.delete([str(photo_id)])
        return bool(deleted)
