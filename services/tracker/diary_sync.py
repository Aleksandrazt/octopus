"""
Записи о завершённой позиции и о цитате из неё в дневнике по просьбе пользователя
"""

import logging
from collections.abc import Callable
from datetime import date
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.diary.client import DiaryUnavailableError
from services.common.diary.delivery import NoteImage
from services.tracker.contracts import (
    DiaryNotes,
    ItemData,
    Items,
    QuoteData,
    Quotes,
    QuoteStores,
    QuoteTemplates,
)
from services.tracker.diary_note import FinishedItem, QuotedItem, diary_note, quote_diary_note
from services.tracker.enums import TrackStatus
from services.tracker.service import ItemNotFoundError

logger = logging.getLogger(__name__)


def finished_item(item: ItemData) -> FinishedItem:
    """
    Выделить из позиции поля для записи дневника
    """
    return FinishedItem(
        kind=item.kind,
        title=item.title,
        rating=item.rating,
        creator=item.creator,
        year=item.year,
        genres=list(item.genres),
        platform=item.platform,
        comment=item.comment,
        finished_at=item.finished_at,
        images=[NoteImage(image.id_, image.content_type, image.caption) for image in item.images],
    )


def quoted_item(item: ItemData, quote: QuoteData) -> QuotedItem:
    """
    Выделить из цитаты и её позиции поля для записи дневника
    """
    return QuotedItem(
        kind=item.kind,
        title=item.title,
        creator=item.creator,
        text=quote.text,
        source=quote.source,
    )


class QuoteNotFoundError(LookupError):
    """
    Цитаты с таким UUID нет
    """


class ItemNotCompletedError(ValueError):
    """
    О позиции можно написать в дневник только после отметки «завершено»
    """


class DiaryWriter[Session]:
    """
    Пишет в дневник о завершённой позиции или о цитате, когда пользователь об этом просит

    Повторный вызов не дублирует запись: доставка помнит созданную запись.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        quotes_factory: Callable[[Session], Quotes],
        delivery: DiaryNotes,
        templates: QuoteTemplates,
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить движок, фабрики позиций и цитат, доставку записей и типы записей дневника
        """
        self._stores = UnitOfWork(
            engine, lambda session: QuoteStores(items_factory(session), quotes_factory(session))
        )
        self._delivery = delivery
        self._templates = templates
        self._today = today

    async def write(self, item_id: UUID) -> UUID:
        """
        Создать или дополнить запись дневника о позиции и вернуть её UUID

        Недоступность Diary передаётся вызывающему как DiaryUnavailableError.
        """
        async with self._stores() as stores:
            item = await stores.items.get(item_id)
        if item is None:
            raise ItemNotFoundError(item_id)
        if item.status != TrackStatus.COMPLETED:
            raise ItemNotCompletedError(item_id)

        async def remember(entry_id: UUID | None) -> None:
            """
            Сохранить запись дневника позиции в отдельной транзакции
            """
            async with self._stores() as stores:
                await stores.items.set_diary_entry(item_id, entry_id)

        note = diary_note(finished_item(item), self._today())
        return await self._delivery.deliver(note, item.diary_entry_id, remember)

    async def write_quote(self, quote_id: UUID) -> UUID:
        """
        Создать запись дневника с цитатой и вернуть её UUID; повтор вернёт ту же запись

        Цитату можно записать на любом этапе позиции, не только после завершения.
        Недоступность Diary передаётся вызывающему как DiaryUnavailableError.
        """
        async with self._stores() as stores:
            quote = await stores.quotes.get(quote_id)
            item = None if quote is None else await stores.items.get(quote.item_id)
        if quote is None or item is None:
            raise QuoteNotFoundError(quote_id)

        async def remember(entry_id: UUID | None) -> None:
            """
            Сохранить запись дневника цитаты в отдельной транзакции
            """
            async with self._stores() as stores:
                await stores.quotes.set_diary_entry(quote_id, entry_id)

        # Тип ищется и при повторе: запись могли удалить в дневнике, тогда она создаётся заново
        template_id = await self._templates.quote_template()
        note = quote_diary_note(quoted_item(item, quote), self._today(), template_id)
        return await self._delivery.deliver(note, quote.diary_entry_id, remember)

    async def forget_deleted(self) -> int:
        """
        Убрать у позиций и цитат ссылки на записи, удалённые в дневнике, и вернуть их число

        Сверка фоновая и идёт при каждом открытии трекера: пока Diary недоступен, ссылки
        остаются до следующей сверки, а недоступность не считается ошибкой запроса.
        """
        async with self._stores() as stores:
            linked = await stores.items.diary_entries()
            linked += await stores.quotes.diary_entries()
        try:
            gone = await self._delivery.gone(linked)
        except DiaryUnavailableError as error:
            logger.warning("Сверка записей дневника отложена: %s", error)
            return 0
        if not gone:
            return 0
        async with self._stores() as stores:
            items = await stores.items.forget_diary_entries(gone)
            return items + await stores.quotes.forget_diary_entries(gone)
