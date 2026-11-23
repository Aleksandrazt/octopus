"""
Общее управление сессиями базы данных
"""

from contextlib import AbstractAsyncContextManager

from sqlalchemy import URL
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


class DatabaseEngine:
    """
    Асинхронный движок базы данных с пулом соединений
    """

    def __init__(self, url: URL) -> None:
        """
        Настроить пул соединений и фабрику сессий по URL подключения
        """
        self._engine = create_async_engine(url, pool_pre_ping=True)
        self._sessions = async_sessionmaker(self._engine, expire_on_commit=False)

    def transaction(self) -> AbstractAsyncContextManager[AsyncSession]:
        """
        Открыть сессию, подтвердить транзакцию при успехе и откатить при ошибке
        """
        return self._sessions.begin()

    async def dispose(self) -> None:
        """
        Освободить ресурсы движка при остановке сервиса
        """
        await self._engine.dispose()
