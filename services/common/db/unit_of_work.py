"""
Набор репозиториев одной транзакции
"""

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from services.common.db.transactions import Transactions


class UnitOfWork[Session, StoresT]:
    """
    Открывает транзакцию и выдаёт связанные с ней репозитории сценария
    """

    def __init__(
        self, engine: Transactions[Session], stores_factory: Callable[[Session], StoresT]
    ) -> None:
        """
        Сохранить движок и фабрику набора репозиториев
        """
        self._engine = engine
        self._stores_factory = stores_factory

    @asynccontextmanager
    async def __call__(self) -> AsyncIterator[StoresT]:
        """
        Подтвердить транзакцию при успехе и откатить при ошибке
        """
        async with self._engine.transaction() as session:
            yield self._stores_factory(session)
