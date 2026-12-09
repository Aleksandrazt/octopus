"""
Журнал доставки уведомлений в PostgreSQL
"""

from datetime import UTC, datetime, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert

from services.workflow.models import DevelopmentNotification
from services.workflow.notifications import NotificationLease
from services.workflow.session_repository import SessionRepository

RETRY_BASE_SECONDS: Final = 15
RETRY_MAX_SECONDS: Final = 3600
RETRY_MAX_EXPONENT: Final = 8


class NotificationRepository(SessionRepository):
    """
    Записывает события и управляет выдачей попыток доставки
    """

    async def enqueue(self, run_id: UUID, status: str) -> None:
        """
        Записывает событие перехода с защитой от дублей
        """
        await self.db.execute(
            insert(DevelopmentNotification)
            .values(run_id=run_id, status=status)
            .on_conflict_do_nothing()
        )

    async def claim(self) -> NotificationLease | None:
        """
        Берёт одно событие и откладывает следующую попытку при сбое
        """
        event = await self.db.scalar(
            select(DevelopmentNotification)
            .where(DevelopmentNotification.next_attempt <= func.now())
            .order_by(DevelopmentNotification.next_attempt, DevelopmentNotification.run_id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if event is None:
            return None
        event.attempts += 1
        event.next_attempt = datetime.now(UTC) + timedelta(
            seconds=min(
                RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** min(event.attempts, RETRY_MAX_EXPONENT)
            )
        )
        return NotificationLease(event.run_id, event.status, event.attempts)

    async def complete(self, event: NotificationLease) -> None:
        """
        Удаляет доставленное событие, если попытка не была перевыдана
        """
        await self.db.execute(
            delete(DevelopmentNotification).where(
                DevelopmentNotification.run_id == event.run_id,
                DevelopmentNotification.status == event.status,
                DevelopmentNotification.attempts == event.attempt,
            )
        )
