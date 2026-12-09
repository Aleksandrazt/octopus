"""
Доставка событий из журнала уведомлений
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Final, Protocol
from uuid import UUID

import httpx

from services.common.db.transactions import Transactions

logger = logging.getLogger(__name__)
DEVELOPMENT_EVENTS_PATH: Final = "/development/events"


@dataclass(frozen=True, slots=True)
class NotificationLease:
    """
    Событие и номер выданной попытки доставки
    """

    run_id: UUID
    status: str
    attempt: int


class NotificationOutbox(Protocol):
    """
    Журнал исходящих уведомлений
    """

    async def enqueue(self, run_id: UUID, status: str) -> None:
        """
        Регистрирует событие в транзакции перехода
        """
        ...


class NotificationDelivery(Protocol):
    """
    Резервирование и подтверждение доставки
    """

    async def claim(self) -> NotificationLease | None:
        """
        Резервирует ближайшее доступное к отправке событие
        """
        ...

    async def complete(self, event: NotificationLease) -> None:
        """
        Подтверждает доставку выданной попытки
        """
        ...


@dataclass(frozen=True, slots=True)
class NotificationPublisher[Session]:
    """
    Доставляет события в сервис Notifications вне транзакции
    """

    engine: Transactions[Session]
    repository: Callable[[Session], NotificationDelivery]
    http: httpx.AsyncClient
    url: str

    async def publish(self) -> None:
        """
        Отправляет зарезервированное событие и подтверждает его при успехе
        """
        async with self.engine.transaction() as session:
            event = await self.repository(session).claim()
        if event is None:
            return

        try:
            response = await self.http.post(
                f"{self.url}{DEVELOPMENT_EVENTS_PATH}",
                json={"run_id": str(event.run_id), "status": event.status},
            )
        except httpx.RequestError:
            # Текст ошибки httpx содержит адрес с возможными секретами, причину не пишем
            logger.warning(
                "Уведомление о запуске %s не доставлено: сервис недоступен", event.run_id
            )
            return
        if not response.is_success:
            logger.warning(
                "Уведомление о запуске %s отклонено со статусом %s",
                event.run_id,
                response.status_code,
            )
            return
        async with self.engine.transaction() as session:
            await self.repository(session).complete(event)
