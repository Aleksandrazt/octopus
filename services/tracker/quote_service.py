"""
Цитаты позиций трекера
"""

from collections.abc import Callable
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.tracker.contracts import Items, Quotes, QuoteStores
from services.tracker.schema.item import CreateQuote, QuoteSlot, UpdateQuote
from services.tracker.service import ItemNotFoundError


class QuoteService[Session]:
    """
    Добавляет, меняет и удаляет цитаты позиций
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        quotes_factory: Callable[[Session], Quotes],
    ) -> None:
        """
        Сохранить движок и фабрики хранилищ позиций и цитат
        """
        self._stores = UnitOfWork(
            engine, lambda session: QuoteStores(items_factory(session), quotes_factory(session))
        )

    async def add(self, item_id: UUID, record: CreateQuote) -> UUID:
        """
        Добавить цитату в конец списка позиции

        Позиция блокируется, чтобы две одновременные цитаты не заняли одно место.
        """
        async with self._stores() as stores:
            if await stores.items.lock(item_id) is None:
                raise ItemNotFoundError(item_id)
            quote = await stores.quotes.create(
                QuoteSlot(
                    **record.model_dump(),
                    item_id=item_id,
                    position=await stores.quotes.next_position(item_id),
                )
            )
            return quote.id_

    async def update(self, quote_id: UUID, record: UpdateQuote) -> bool:
        """
        Изменить текст, источник или место цитаты
        """
        async with self._stores() as stores:
            return await stores.quotes.update(quote_id, record) is not None

    async def delete(self, quote_id: UUID) -> bool:
        """
        Удалить цитату
        """
        async with self._stores() as stores:
            return bool(await stores.quotes.delete_many([quote_id]))
