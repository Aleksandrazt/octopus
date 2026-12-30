"""
Заготовка поста о позиции трекера в сервисе публикаций
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from itertools import batched
from typing import Final
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.publications.contracts import (
    IllustrationRejectedError,
    PublicationsUnavailableError,
    QuoteRejectedError,
)
from services.common.publications.links import PUBLICATIONS_BATCH, gone_publications
from services.tracker.contracts import FileContents, ItemData, Items, PublicationDrafts
from services.tracker.diary_sync import finished_item
from services.tracker.post_draft import draft_plan, draft_title
from services.tracker.service import ItemNotFoundError

logger = logging.getLogger(__name__)

# Начало ключа источника у заготовок о позициях трекера
ITEM_SOURCE_PREFIX: Final = "tracker"


def item_source(item_id: UUID, pass_number: int = 0) -> str:
    """
    Источник заготовки: по нему Publications не создаёт вторую заготовку того же раза

    Первый раз — tracker:<id>, как до появления повторов; повтор номер N получает
    tracker:<id>:N, поэтому у каждого раза своя заготовка, а прежние не трогаются.
    """
    key = f"{ITEM_SOURCE_PREFIX}:{item_id}"
    return f"{key}:{pass_number}" if pass_number else key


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


@dataclass(frozen=True, slots=True)
class SyncOutcome:
    """
    Итог сверки: у скольких позиций убрана ссылка и у скольких постов исправлен вид
    """

    cleared: int = 0
    retyped: int = 0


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
        files: FileContents,
    ) -> None:
        """
        Сохранить движок, фабрику позиций, клиент Publications и хранилище файлов
        """
        self._items = UnitOfWork(engine, items_factory)
        self._publications = publications
        self._files = files

    async def draft(self, item_id: UUID) -> UUID:
        """
        Создать заготовку поста о позиции или вернуть уже созданную

        Недоступность Publications передаётся вызывающему как PublicationsUnavailableError.
        """
        async with self._items() as items:
            item = await items.get(item_id)
        if item is None:
            raise ItemNotFoundError(item_id)
        source = finished_item(item)
        publication_id = await self._publications.create_draft(
            draft_title(source),
            draft_plan(source),
            item_source(item.id_, len(item.passes)),
            source_type=item.kind.value,
        )
        if publication_id != item.publication_id:
            await self._transfer_images(publication_id, item)
            await self._transfer_quotes(publication_id, item)
            async with self._items() as items:
                await items.set_publication(item.id_, publication_id)
        return publication_id

    async def sync(self) -> SyncOutcome:
        """
        Убрать ссылки на удалённые заготовки и сообщить Publications виды позиций остальных

        Сверка фоновая и идёт при каждом открытии трекера: пока Publications недоступен
        (например, ещё запускается вместе со стендом), она откладывается до следующего раза,
        а недоступность не считается ошибкой запроса. После первого сбоя сверка
        останавливается, чтобы не ждать недоступный сервис дважды.
        """
        cleared = retyped = 0
        try:
            cleared = await self._forget_deleted()
            retyped = await self._share_kinds()
        except PublicationsUnavailableError as error:
            logger.warning("Сверка заготовок отложена: %s", error)
        return SyncOutcome(cleared=cleared, retyped=retyped)

    async def _forget_deleted(self) -> int:
        """
        Убрать у позиций ссылки на удалённые заготовки и вернуть их число
        """
        async with self._items() as items:
            linked = await items.publications()
        gone = await gone_publications(self._publications, linked)
        if not gone:
            return 0
        async with self._items() as items:
            return await items.forget_publications(gone)

    async def _share_kinds(self) -> int:
        """
        Сообщить Publications виды позиций, о которых посты, и вернуть число исправленных постов

        Так вид получают посты, созданные до его появления, и посты позиций, у которых вид
        сменили.
        """
        async with self._items() as items:
            kinds = await items.publication_kinds()
        changed = 0
        for batch in batched(kinds.items(), PUBLICATIONS_BATCH, strict=False):
            changed += await self._publications.set_source_types(
                {publication_id: kind.value for publication_id, kind in batch}
            )
        return changed

    async def _transfer_images(self, publication_id: UUID, item: ItemData) -> None:
        """
        Перенести все картинки позиции по порядку

        Пропавший с диска и отклонённый Publications файлы пропускаются: из-за одного
        кадра заготовка не должна застревать на каждом повторе.
        """
        for image in item.images:
            content = await self._files.content(str(image.id_), image.content_type)
            if content is None:
                logger.warning("Файл изображения %s отсутствует в хранилище", image.id_)
                continue
            try:
                await self._publications.add_illustration(
                    publication_id, content, image.caption, image_source(image.id_)
                )
            except IllustrationRejectedError:
                logger.warning("Publications не принял кадр %s, он пропущен", image.id_)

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
