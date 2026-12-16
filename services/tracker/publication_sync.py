"""
Заготовка поста о позиции трекера в сервисе публикаций
"""

import logging
from collections.abc import Callable, Sequence
from itertools import batched
from pathlib import Path
from typing import Final, Protocol
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.diary.delivery import FilePaths
from services.tracker.contracts import ItemData, Items
from services.tracker.diary_sync import finished_item
from services.tracker.post_draft import draft_plan, draft_title
from services.tracker.publications_client import (
    AlbumFullError,
    IllustrationRejectedError,
    QuoteRejectedError,
)
from services.tracker.service import ItemNotFoundError

logger = logging.getLogger(__name__)

# Совпадает с MAX_ILLUSTRATIONS сервиса Publications: больше картинок пост не примет
MAX_DRAFT_IMAGES: Final = 10
# Сколько заготовок сверяется с Publications за один запрос
PUBLICATIONS_CHECK_BATCH: Final = 1000


class PublicationDrafts(Protocol):
    """
    Заготовки публикаций, нужные трекеру
    """

    async def create_draft(self, title: str, plan: Sequence[str], source_key: str) -> UUID:
        """
        Создаёт заготовку с планом или возвращает уже созданную из того же источника
        """
        ...

    async def add_illustration(
        self,
        publication_id: UUID,
        path: Path,
        content_type: str,
        caption: str | None,
        source_key: str,
    ) -> None:
        """
        Добавляет картинку в альбом заготовки
        """
        ...

    async def add_quote(
        self, publication_id: UUID, text: str, source: str | None, source_key: str
    ) -> None:
        """
        Добавляет цитату в заготовку
        """
        ...

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из заготовок, которые ещё есть
        """
        ...


def item_source(item_id: UUID) -> str:
    """
    Источник заготовки: по нему Publications не создаёт вторую заготовку той же позиции
    """
    return f"tracker:{item_id}"


def quote_source(quote_id: UUID) -> str:
    """
    Источник цитаты: по нему Publications не переносит одну цитату дважды
    """
    return f"tracker-quote:{quote_id}"


def image_source(image_id: UUID) -> str:
    """
    Источник картинки: по нему Publications не переносит один кадр дважды
    """
    return f"tracker-image:{image_id}"


class PostDrafter[Session]:
    """
    Создаёт заготовку поста со сведениями, мыслями, картинками и цитатами позиции

    Картинки и цитаты переносятся, только когда заготовка новая для позиции: если
    пользователь удалил перенесённое в заготовке, повторный запрос его не вернёт.
    Ссылка на заготовку запоминается после переноса, поэтому сбой посередине повторит
    перенос, а уже перенесённое Publications узнает по источнику.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        publications: PublicationDrafts,
        files: FilePaths,
    ) -> None:
        """
        Сохранить движок, фабрику позиций, клиент Publications и хранилище файлов
        """
        self._engine = engine
        self._items_factory = items_factory
        self._publications = publications
        self._files = files

    async def draft(self, item_id: UUID) -> UUID:
        """
        Создать заготовку поста о позиции или вернуть уже созданную

        Недоступность Publications передаётся вызывающему как PublicationsUnavailableError.
        """
        async with self._engine.transaction() as session:
            item = await self._items_factory(session).get(item_id)
        if item is None:
            raise ItemNotFoundError(item_id)
        source = finished_item(item)
        publication_id = await self._publications.create_draft(
            draft_title(source), draft_plan(source), item_source(item.id_)
        )
        if publication_id != item.publication_id:
            await self._transfer_images(publication_id, item)
            await self._transfer_quotes(publication_id, item)
            async with self._engine.transaction() as session:
                await self._items_factory(session).set_publication(item.id_, publication_id)
        return publication_id

    async def forget_deleted(self) -> int:
        """
        Убрать у позиций ссылки на удалённые заготовки и вернуть их число
        """
        async with self._engine.transaction() as session:
            linked = await self._items_factory(session).publications()
        existing: set[UUID] = set()
        for batch in batched(linked, PUBLICATIONS_CHECK_BATCH, strict=False):
            existing |= await self._publications.existing(batch)
        gone = set(linked) - existing
        if not gone:
            return 0
        async with self._engine.transaction() as session:
            return await self._items_factory(session).forget_publications(gone)

    async def _transfer_images(self, publication_id: UUID, item: ItemData) -> None:
        """
        Перенести первые картинки позиции

        Пропавший с диска и отклонённый Publications файлы пропускаются: из-за одного
        кадра заготовка не должна застревать на каждом повторе.
        """
        for image in list(item.images)[:MAX_DRAFT_IMAGES]:
            path = self._files.path(str(image.id_))
            if not path.is_file():
                logger.warning("Файл изображения %s отсутствует в хранилище", image.id_)
                continue
            try:
                await self._publications.add_illustration(
                    publication_id, path, image.content_type, image.caption, image_source(image.id_)
                )
            except IllustrationRejectedError:
                logger.warning("Publications не принял кадр %s, он пропущен", image.id_)
            except AlbumFullError:
                logger.info(
                    "Альбом заготовки %s заполнен, остальные кадры не переносятся", item.id_
                )
                return

    async def _transfer_quotes(self, publication_id: UUID, item: ItemData) -> None:
        """
        Перенести цитаты позиции по порядку; отклонённая цитата пропускается
        """
        for quote in item.quotes:
            try:
                await self._publications.add_quote(
                    publication_id, quote.text, quote.source, quote_source(quote.id_)
                )
            except QuoteRejectedError:
                logger.warning("Publications не принял цитату %s, она пропущена", quote.id_)
