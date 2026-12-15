"""
Цитаты позиций трекера
"""

from collections.abc import Callable
from uuid import UUID

from services.common.db.transactions import Transactions
from services.tracker.contracts import Items, Quotes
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
        self._engine = engine
        self._items_factory = items_factory
        self._quotes_factory = quotes_factory

    async def add(self, item_id: UUID, record: CreateQuote) -> UUID:
        """
        Добавить цитату в конец списка позиции
        """
        async with self._engine.transaction() as session:
            if await self._items_factory(session).get(item_id) is None:
                raise ItemNotFoundError(item_id)
            quotes = self._quotes_factory(session)
            quote = await quotes.create(
                QuoteSlot(
                    **record.model_dump(),
                    item_id=item_id,
                    position=await quotes.next_position(item_id),
                )
            )
            return quote.id_

    async def update(self, quote_id: UUID, record: UpdateQuote) -> bool:
        """
        Изменить текст, источник или место цитаты
        """
        async with self._engine.transaction() as session:
            return await self._quotes_factory(session).update(quote_id, record) is not None

    async def delete(self, quote_id: UUID) -> bool:
        """
        Удалить цитату
        """
        async with self._engine.transaction() as session:
            return bool(await self._quotes_factory(session).delete_many([quote_id]))
