"""
Сценарии трекера: позиции, их изображения, импорт и топ авторов
"""

import logging
from collections.abc import AsyncIterable, AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import override
from uuid import UUID, uuid4

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.files import MediaFiles, StoredFile, UploadRules, save_then_record
from services.tracker.contracts import ImageData, Images, ItemData, Items
from services.tracker.schema.item import (
    CreateItem,
    ImageSlot,
    ImportedItem,
    ImportResult,
    ItemFilter,
    TopCreator,
    TopCreatorsQuery,
    UpdateImage,
    UpdateItem,
)
from services.tracker.status_policy import with_status_dates
from services.tracker.top_creators import top_creators

logger = logging.getLogger(__name__)


class ItemNotFoundError(LookupError):
    """
    Позиция трекера не найдена
    """


@dataclass(frozen=True, slots=True)
class ImageContent:
    """
    Файл изображения и его MIME-тип
    """

    path: Path
    content_type: str


@dataclass(frozen=True, slots=True)
class TrackerStores:
    """
    Хранилища позиций и изображений одной транзакции
    """

    items: Items
    images: Images


class TrackerService[Session](
    CrudService[Session, ItemData, CreateItem, UpdateItem, ItemFilter, Items]
):
    """
    Управление позициями трекера и согласованное хранение их изображений
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        images_factory: Callable[[Session], Images],
        files: MediaFiles,
        upload_rules: UploadRules,
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить движок, фабрики хранилищ, файлы, правила загрузки и источник даты
        """
        super().__init__(engine, items_factory)
        self._images_factory = images_factory
        self._files = files
        self._upload_rules = upload_rules
        self._today = today

    @asynccontextmanager
    async def _stores(self) -> AsyncIterator[TrackerStores]:
        """
        Открыть хранилища позиций и изображений в одной транзакции
        """
        async with self._engine.transaction() as session:
            yield TrackerStores(self._repository_factory(session), self._images_factory(session))

    @override
    async def create(self, record: CreateItem) -> UUID:
        """
        Сохранить позицию с датами по статусу
        """
        async with self._stores() as stores:
            item = await stores.items.create(with_status_dates(record, self._today()))
            return item.id_

    @override
    async def update(self, record_id: UUID, record: UpdateItem) -> bool:
        """
        Изменить позицию, согласовав даты с новым статусом
        """
        async with self._stores() as stores:
            current = await stores.items.get(record_id)
            if current is None:
                return False
            record = with_status_dates(record, self._today(), current.started_at)
            return await stores.items.update(record_id, record) is not None

    @override
    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить позиции вместе с метаданными и файлами их изображений
        """
        async with self._stores() as stores:
            image_ids = await stores.images.ids_for_items(record_ids)
            deleted = await stores.items.delete_many(record_ids)
        await self._files.delete(str(image_id) for image_id in image_ids)
        return deleted

    async def import_items(self, records: Sequence[ImportedItem]) -> ImportResult:
        """
        Добавить позиции из внешнего источника без записей в дневник: это прошлое

        Позиции, уже импортированные раньше, пропускаются по их ключу.
        """
        async with self._stores() as stores:
            created = await stores.items.import_many(records)
        return ImportResult(created=created, skipped=len(records) - created)

    async def top_creators(self, query: TopCreatorsQuery) -> list[TopCreator]:
        """
        Вернуть авторов с наивысшей взвешенной оценкой
        """
        async with self._stores() as stores:
            stats = await stores.items.creator_stats(query.kind)
        return top_creators(stats, query.threshold, query.limit)

    async def add_image(
        self, item_id: UUID, chunks: AsyncIterable[bytes], caption: str | None
    ) -> UUID:
        """
        Сохранить изображение в конце позиции
        """
        image_id = uuid4()

        async def record(stored: StoredFile) -> None:
            """
            Записать метаданные изображения существующей позиции
            """
            async with self._stores() as stores:
                if await stores.items.get(item_id) is None:
                    raise ItemNotFoundError(item_id)
                slot = ImageSlot(
                    id_=image_id,
                    item_id=item_id,
                    content_type=stored.content_type,
                    size=stored.size,
                    caption=caption,
                    position=await stores.images.next_position(item_id),
                )
                await stores.images.create(slot)

        await save_then_record(self._files, str(image_id), chunks, self._upload_rules, record)
        return image_id

    async def image_content(self, image_id: UUID) -> ImageContent | None:
        """
        Найти файл изображения и его тип
        """
        async with self._stores() as stores:
            image: ImageData | None = await stores.images.get(image_id)
        if image is None:
            return None
        path = self._files.path(str(image.id_))
        if not path.is_file():
            logger.warning("Файл изображения %s отсутствует в хранилище", image_id)
            return None
        return ImageContent(path=path, content_type=image.content_type)

    async def update_image(self, image_id: UUID, record: UpdateImage) -> bool:
        """
        Изменить подпись или место изображения
        """
        async with self._stores() as stores:
            return await stores.images.update(image_id, record) is not None

    async def delete_image(self, image_id: UUID) -> bool:
        """
        Удалить метаданные и файл изображения
        """
        async with self._stores() as stores:
            deleted = await stores.images.delete_many([image_id])
        if deleted:
            await self._files.delete([str(image_id)])
        return bool(deleted)
