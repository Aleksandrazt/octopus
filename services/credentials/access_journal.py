"""
Постоянный журнал выдачи открытых значений и отказов в выдаче

Журнал хранит, кто и когда получил значение записи или набора env, кому отказано и
сколько записей ушло в выгрузку. Сами значения в журнал не попадают. Журнал запросов
в памяти (/monitoring) продолжает работать как раньше, а этот переживает перезапуск.
"""

import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Final, Protocol
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.credentials.enums import AccessAction, AccessOutcome

__all__ = [
    "AccessEvents",
    "AccessJournal",
    "AccessLog",
    "AccessRecord",
    "retention_from_env",
]

logger = logging.getLogger(__name__)

RETENTION_VARIABLE: Final = "CREDENTIALS_ACCESS_LOG_DAYS"
DEFAULT_RETENTION_DAYS: Final = 365
# Устаревшие события удаляются не чаще раза в час, чтобы не нагружать каждую выдачу
PRUNE_INTERVAL_SECONDS: Final = 3600


@dataclass(frozen=True, slots=True)
class AccessRecord:
    """
    Событие журнала: вид обращения, итог, кто обратился и к какой записи
    """

    action: AccessAction
    outcome: AccessOutcome
    caller: str
    record_id: UUID | None = None
    record_key: str | None = None
    items: int | None = None


class AccessLog(Protocol):
    """
    Журнал выдачи, в который сценарии Credentials записывают обращения
    """

    async def record(self, event: AccessRecord) -> None:
        """
        Сохраняет событие
        """
        ...


class AccessEvents(Protocol):
    """
    Хранилище событий журнала выдачи
    """

    async def add(self, event: AccessRecord) -> None:
        """
        Добавляет событие
        """
        ...

    async def prune(self, before: datetime) -> int:
        """
        Удаляет события старше момента и возвращает их число
        """
        ...


def retention_from_env() -> timedelta:
    """
    Срок хранения событий из CREDENTIALS_ACCESS_LOG_DAYS
    """
    days = int(os.getenv(RETENTION_VARIABLE) or DEFAULT_RETENTION_DAYS)
    if days <= 0:
        raise ValueError(f"{RETENTION_VARIABLE} должен быть больше нуля")
    return timedelta(days=days)


class AccessJournal[Session]:
    """
    Пишет события выдачи в базу в отдельной транзакции и удаляет устаревшие

    Ошибка записи не глушится: значение без следа в журнале не выдаётся.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], AccessEvents],
        retention: timedelta = timedelta(days=DEFAULT_RETENTION_DAYS),
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """
        Сохранить движок транзакций, фабрику хранилища, срок хранения и часы очистки
        """
        self._repository = UnitOfWork(engine, repository_factory)
        self._retention = retention
        self._clock = clock
        self._next_prune = clock()

    async def record(self, event: AccessRecord) -> None:
        """
        Сохранить событие и при необходимости удалить события старше срока хранения
        """
        async with self._repository() as repository:
            await repository.add(event)
            if self._clock() >= self._next_prune:
                self._next_prune = self._clock() + PRUNE_INTERVAL_SECONDS
                removed = await repository.prune(datetime.now(UTC) - self._retention)
                if removed:
                    logger.info("Из журнала выдачи удалено устаревших событий: %d", removed)
