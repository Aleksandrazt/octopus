"""
Запись событий журнала выдачи в PostgreSQL
"""

from datetime import datetime

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from services.credentials.access_journal import AccessRecord
from services.credentials.models.access_event import AccessEvent


class AccessEventRepository:
    """
    Добавляет события журнала выдачи и удаляет устаревшие
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии открытой транзакции
        """
        self._session = session

    async def add(self, event: AccessRecord) -> None:
        """
        Сохранить событие; время ставит база
        """
        self._session.add(
            AccessEvent(
                action=event.action.value,
                outcome=event.outcome.value,
                caller=event.caller,
                record_id=event.record_id,
                record_key=event.record_key,
                items=event.items,
            )
        )
        await self._session.flush()

    async def prune(self, before: datetime) -> int:
        """
        Удалить события старше указанного момента и вернуть их число
        """
        result = await self._session.execute(
            delete(AccessEvent).where(AccessEvent.occurred_at < before)
        )
        return result.rowcount or 0
