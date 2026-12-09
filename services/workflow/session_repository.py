"""
Общая основа репозиториев Workflow в открытой транзакции
"""

from sqlalchemy.ext.asyncio import AsyncSession


class SessionRepository:
    """
    Привязывает репозиторий к сессии транзакции, открытой прикладным сервисом
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Принимает открытую сессию
        """
        self.db = session
