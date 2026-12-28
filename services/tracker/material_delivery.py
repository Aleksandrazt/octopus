"""
Дополнение публикации материалами позиции трекера, которых в ней ещё нет
"""

import hashlib
import logging
from collections.abc import Callable, Collection
from dataclasses import dataclass
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.publications.contracts import (
    IllustrationRejectedError,
    PlanPointRejectedError,
    PublicationMaterials,
    PublicationNotFoundError,
    QuoteRejectedError,
)
from services.tracker.contracts import (
    FileContents,
    ImageData,
    ItemData,
    MaterialStores,
    PublicationTarget,
    QuoteData,
)
from services.tracker.material_policy import unpublished_notes, unpublished_quotes
from services.tracker.material_sync import AddedCounts, ItemSource, MissingMaterials
from services.tracker.publication_sync import image_source, quote_source
from services.tracker.schema.item import image_content_url
from services.tracker.schema.materials import ChosenMaterials
from services.tracker.service import ItemNotFoundError

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class CardImage:
    """
    Кадр позиции с адресом файла
    """

    id_: UUID
    caption: str | None
    content_url: str


class MaterialDelivery[Session]:
    """
    Показывает новое в позиции трекера и переносит выбранное в её публикацию

    Перенос только добавляет: в публикации ничего не меняется и не удаляется. Новизна
    проверяется заново при каждом переносе, поэтому повтор ничего не дублирует.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], MaterialStores],
        publications: PublicationTarget,
        files: FileContents,
    ) -> None:
        """
        Сохранить движок, фабрику хранилищ, клиент Publications и файлы кадров
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._publications = publications
        self._files = files

    async def missing(self, publication_id: UUID) -> MissingMaterials[CardImage, QuoteData]:
        """
        Найти материалы позиции, которых нет в публикации
        """
        materials = await self._publications.materials(publication_id)
        source = ItemSource.parse(materials.source_key)
        item = await self._item(source.item_id)
        past = source.past_pass(item)
        return MissingMaterials(
            item_id=item.id_,
            item_title=item.title,
            past_pass=source.pass_number + 1 if past else None,
            images=[
                CardImage(image.id_, image.caption, image_content_url(image.id_))
                for image in await self._unpublished_images(item, materials)
            ],
            quotes=unpublished_quotes(item.quotes, materials.quotes),
            notes=unpublished_notes(past or item, materials.plan),
        )

    async def add(self, publication_id: UUID, chosen: ChosenMaterials) -> AddedCounts:
        """
        Перенести выбранное в публикацию

        Сбой Publications посередине оставляет уже добавленное: повтор продолжит с остального.
        """
        materials = await self._publications.materials(publication_id)
        source = ItemSource.parse(materials.source_key)
        item = await self._item(source.item_id)
        images = await self._add_images(publication_id, item, materials, set(chosen.images))
        quotes = await self._add_quotes(publication_id, item, materials, set(chosen.quotes))
        notes = await self._add_notes(publication_id, source, set(chosen.notes))
        return AddedCounts(
            images=images[0],
            quotes=quotes[0],
            notes=notes[0],
            rejected=images[1] + quotes[1] + notes[1],
        )

    async def _item(self, item_id: UUID) -> ItemData:
        """
        Прочитать позицию или сообщить, что её нет
        """
        async with self._stores() as stores:
            item = await stores.items.get(item_id)
        if item is None:
            raise ItemNotFoundError(item_id)
        return item

    async def _unpublished_images(
        self, item: ItemData, materials: PublicationMaterials
    ) -> list[ImageData]:
        """
        Кадры, которых нет в публикации

        Перенесённый кадр узнаётся по ключу источника. Картинки, добавленные в публикацию
        вручную, скачиваются для сравнения, только если размер совпал с непереданным кадром.
        """
        known = {image.source_key for image in materials.illustrations}
        left = [image for image in item.images if image_source(image.id_) not in known]
        own = {image_source(image.id_) for image in item.images}
        sizes = {image.size for image in left}
        hashes: set[str] = set()
        for illustration in materials.illustrations:
            if illustration.size not in sizes or illustration.source_key in own:
                continue
            try:
                content = await self._publications.illustration_content(illustration.id_)
            except PublicationNotFoundError:
                continue
            hashes.add(hashlib.sha256(content).hexdigest())
        return [image for image in left if image.sha256 not in hashes]

    async def _add_images(
        self,
        publication_id: UUID,
        item: ItemData,
        materials: PublicationMaterials,
        chosen: Collection[UUID],
    ) -> tuple[int, int]:
        """
        Перенести выбранные кадры по порядку; вернуть число новых и непринятых

        Пропавший или отклонённый Publications файл не мешает остальным.
        """
        if not chosen:
            return 0, 0
        added = rejected = 0
        for image in await self._unpublished_images(item, materials):
            if image.id_ not in chosen:
                continue
            content = await self._files.content(str(image.id_), image.content_type)
            try:
                if content is None:
                    raise IllustrationRejectedError(image.id_)
                await self._publications.add_illustration(
                    publication_id, content, image.caption, image_source(image.id_)
                )
            except IllustrationRejectedError:
                logger.warning("Кадр %s не перенесён в публикацию", image.id_)
                rejected += 1
                continue
            added += 1
        return added, rejected

    async def _add_quotes(
        self,
        publication_id: UUID,
        item: ItemData,
        materials: PublicationMaterials,
        chosen: Collection[UUID],
    ) -> tuple[int, int]:
        """
        Перенести выбранные цитаты; вернуть число новых и непринятых
        """
        added = rejected = 0
        for quote in unpublished_quotes(item.quotes, materials.quotes):
            if quote.id_ not in chosen:
                continue
            try:
                await self._publications.add_quote(
                    publication_id, quote.text, quote.source, quote_source(quote.id_)
                )
            except QuoteRejectedError:
                logger.warning("Цитата %s не перенесена в публикацию", quote.id_)
                rejected += 1
                continue
            added += 1
        return added, rejected

    async def _add_notes(
        self, publication_id: UUID, source: ItemSource, chosen: Collection[str]
    ) -> tuple[int, int]:
        """
        Дописать выбранные строки заметок в план; вернуть число новых и непринятых

        У пункта плана нет ключа источника, поэтому позиция блокируется, а план читается
        заново: двойное нажатие не допишет одно и то же дважды.
        """
        if not chosen:
            return 0, 0
        added = rejected = 0
        async with self._stores() as stores:
            item = await stores.items.lock(source.item_id)
            if item is None:
                raise ItemNotFoundError(source.item_id)
            plan = (await self._publications.materials(publication_id)).plan
            for note in unpublished_notes(source.past_pass(item) or item, plan):
                if note not in chosen:
                    continue
                try:
                    await self._publications.add_plan_point(publication_id, note)
                except PlanPointRejectedError:
                    logger.warning("План публикации %s не принял заметку", publication_id)
                    rejected += 1
                    continue
                added += 1
        return added, rejected
