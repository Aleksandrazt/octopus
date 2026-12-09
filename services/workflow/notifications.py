"""
Доставка событий из журнала уведомлений
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

import httpx

from services.common.db.transactions import Transactions


@dataclass(frozen=True)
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


@dataclass(frozen=True)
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
                f"{self.url}/development/events",
                json={"run_id": str(event.run_id), "status": event.status},
            )
        except httpx.RequestError:
            return
        if response.is_success:
            async with self.engine.transaction() as session:
                await self.repository(session).complete(event)
