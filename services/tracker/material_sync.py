"""
Перенос материалов публикации обратно в позицию трекера, из которой она создана
"""

import hashlib
import logging
from collections.abc import AsyncIterable, AsyncIterator, Callable, Collection
from dataclasses import dataclass
from typing import Final, Protocol, Self
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import UploadError
from services.common.publications.contracts import (
    PublicationImage,
    PublicationMaterials,
    PublicationNotFoundError,
    PublicationQuote,
)
from services.tracker.contracts import (
    ItemData,
    MaterialStores,
    PassData,
    PublicationSource,
)
from services.tracker.material_policy import missing_notes, missing_quotes, with_notes
from services.tracker.publication_sync import ITEM_SOURCE_PREFIX, image_source
from services.tracker.schema.item import QuoteSlot, UpdateItem, UpdatePass
from services.tracker.schema.materials import ChosenMaterials
from services.tracker.service import AddedImageData, ItemNotFoundError

logger = logging.getLogger(__name__)

SOURCE_SEPARATOR: Final = ":"


class NotFromTrackerError(ValueError):
    """
    Публикация создана не из позиции трекера
    """

    def __str__(self) -> str:
        """
        Текст ответа API
        """
        return "Публикация создана не из трекера"


class ItemImages(Protocol):
    """
    Добавление кадров позиции
    """

    async def add_image(
        self, item_id: UUID, chunks: AsyncIterable[bytes], caption: str | None
    ) -> AddedImageData:
        """
        Сохраняет кадр; такой же кадр позиции второй раз не сохраняется
        """
        ...


@dataclass(frozen=True, slots=True)
class ItemSource:
    """
    Позиция и номер её раза, из которых создана публикация
    """

    item_id: UUID
    pass_number: int = 0

    @classmethod
    def parse(cls, source_key: str | None) -> Self:
        """
        Разобрать ключ, который собирает item_source; чужой ключ — NotFromTrackerError
        """
        prefix, _, rest = (source_key or "").partition(SOURCE_SEPARATOR)
        if prefix != ITEM_SOURCE_PREFIX:
            raise NotFromTrackerError(source_key)
        item_id, _, number = rest.partition(SOURCE_SEPARATOR)
        try:
            return cls(UUID(item_id), int(number or 0))
        except ValueError:
            raise NotFromTrackerError(source_key) from None

    def past_pass(self, item: ItemData) -> PassData | None:
        """
        Прошлый раз публикации или None, если она о нынешнем
        """
        return item.passes[self.pass_number] if self.pass_number < len(item.passes) else None


@dataclass(frozen=True, slots=True)
class MissingMaterials[Image, Quote]:
    """
    Материалы одной стороны, которых ещё нет у другой: публикации или позиции

    past_pass — номер прошлого раза с единицы, если публикация о нём, а не о нынешнем.
    """

    item_id: UUID
    item_title: str
    past_pass: int | None
    images: list[Image]
    quotes: list[Quote]
    notes: list[str]


@dataclass(frozen=True, slots=True)
class AddedCounts:
    """
    Сколько перенесено и сколько не принято
    """

    images: int
    quotes: int
    notes: int
    rejected: int


async def single_chunk(content: bytes) -> AsyncIterator[bytes]:
    """
    Скачанный файл потоком из одной части
    """
    yield content


class MaterialSync[Session]:
    """
    Показывает новое в публикации и переносит выбранное в её позицию трекера

    Перенос только добавляет: в позиции ничего не меняется и не удаляется. Новизна
    проверяется заново при каждом переносе, поэтому повтор ничего не дублирует.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], MaterialStores],
        publications: PublicationSource,
        images: ItemImages,
    ) -> None:
        """
        Сохранить движок, фабрику хранилищ, клиент Publications и добавление кадров
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._publications = publications
        self._images = images

    async def missing(
        self, publication_id: UUID
    ) -> MissingMaterials[PublicationImage, PublicationQuote]:
        """
        Найти материалы публикации, которых нет у позиции
        """
        materials = await self._publications.materials(publication_id)
        source = ItemSource.parse(materials.source_key)
        async with self._stores() as stores:
            item = await stores.items.get(source.item_id)
        if item is None:
            raise ItemNotFoundError(source.item_id)
        past = source.past_pass(item)
        return MissingMaterials(
            item_id=item.id_,
            item_title=item.title,
            past_pass=source.pass_number + 1 if past else None,
            images=[
                image for image in materials.illustrations if not await self._attached(image, item)
            ],
            quotes=missing_quotes(materials.quotes, item),
            notes=missing_notes(materials.plan, item, past or item),
        )

    async def add(self, publication_id: UUID, chosen: ChosenMaterials) -> AddedCounts:
        """
        Перенести выбранное в позицию

        Сбой Publications посреди картинок оставляет уже добавленные кадры: повтор
        продолжит с остальных. Цитаты и заметки сохраняются одной транзакцией.
        """
        materials = await self._publications.materials(publication_id)
        source = ItemSource.parse(materials.source_key)
        async with self._stores() as stores:
            if await stores.items.get(source.item_id) is None:
                raise ItemNotFoundError(source.item_id)
        images, rejected = await self._add_images(source.item_id, materials, set(chosen.images))
        quotes, notes = await self._add_texts(source, materials, chosen)
        return AddedCounts(images=images, quotes=quotes, notes=notes, rejected=rejected)

    async def _attached(self, image: PublicationImage, item: ItemData) -> bool:
        """
        Есть ли у позиции такой же файл

        Кадр, пришедший из этой позиции, узнаётся по ключу источника. Остальные картинки
        скачиваются для сравнения, только если совпал размер.
        """
        if image.source_key in {image_source(kept.id_) for kept in item.images}:
            return True
        hashes = {kept.sha256 for kept in item.images if kept.size == image.size}
        if not hashes:
            return False
        try:
            content = await self._publications.illustration_content(image.id_)
        except PublicationNotFoundError:
            # Файл пропал: переносить нечего, поэтому и предлагать его незачем
            return True
        return hashlib.sha256(content).hexdigest() in hashes

    async def _add_images(
        self, item_id: UUID, materials: PublicationMaterials, chosen: Collection[UUID]
    ) -> tuple[int, int]:
        """
        Перенести выбранные картинки по порядку; вернуть число новых и непринятых

        Удалённая или неподходящая картинка пропускается и не мешает остальным.
        """
        added = rejected = 0
        for image in materials.illustrations:
            if image.id_ not in chosen:
                continue
            try:
                content = await self._publications.illustration_content(image.id_)
                result = await self._images.add_image(item_id, single_chunk(content), image.caption)
            except (PublicationNotFoundError, UploadError):
                logger.warning("Картинка %s публикации не перенесена в трекер", image.id_)
                rejected += 1
                continue
            added += not result.duplicate
        return added, rejected

    async def _add_texts(
        self, source: ItemSource, materials: PublicationMaterials, chosen: ChosenMaterials
    ) -> tuple[int, int]:
        """
        Дописать выбранные цитаты и заметки; вернуть их число

        Позиция блокируется, чтобы двойное нажатие не добавило одно и то же дважды.
        Заметки публикации о прошлом разе дописываются в мысли того раза.
        """
        async with self._stores() as stores:
            item = await stores.items.lock(source.item_id)
            if item is None:
                raise ItemNotFoundError(source.item_id)
            picked = set(chosen.quotes)
            quotes = [q for q in missing_quotes(materials.quotes, item) if q.id_ in picked]
            position = await stores.quotes.next_position(item.id_)
            for offset, quote in enumerate(quotes):
                await stores.quotes.create(
                    QuoteSlot(
                        text=quote.text,
                        source=quote.source,
                        item_id=item.id_,
                        position=position + offset,
                    )
                )
            past = source.past_pass(item)
            record = past or item
            wanted = set(chosen.notes)
            notes = [n for n in missing_notes(materials.plan, item, record) if n in wanted]
            if notes:
                updated = with_notes(record.comment, notes)
                if past:
                    await stores.passes.update(past.id_, UpdatePass(comment=updated))
                else:
                    await stores.items.update(item.id_, UpdateItem(comment=updated))
        return len(quotes), len(notes)
