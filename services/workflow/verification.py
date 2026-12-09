"""
Адаптер ожидания результата проверки через брокер задач
"""

import asyncio
from dataclasses import dataclass
from typing import Final

from pydantic import JsonValue
from redis.exceptions import RedisError

from services.common.constant.enums import TaskStatus
from services.common.schemas.task import Task
from services.workflow.contracts import Queue
from services.workflow.errors import VerificationUnavailable

POLL_INTERVAL_SECONDS: Final = 0.2


@dataclass(frozen=True, slots=True)
class QueuedVerification:
    """
    Публикует задачу чтения и ждёт терминального результата Task Manager
    """

    queue: Queue
    timeout: float

    async def execute(self, task: Task) -> JsonValue:
        """
        Возвращает результат либо сообщает причину недоступности проверки
        """
        try:
            async with asyncio.timeout(self.timeout):
                await self.queue.enqueue(task)
                while True:
                    state = await self.queue.state(task.id)
                    if state is not None:
                        if state.status == TaskStatus.SUCCEEDED:
                            return state.result
                        if state.status == TaskStatus.FAILED:
                            raise VerificationUnavailable(state.error or "Ошибка проверки")
                    await asyncio.sleep(POLL_INTERVAL_SECONDS)
        except TimeoutError as exc:
            raise VerificationUnavailable("Истекло время ожидания проверки в очереди") from exc
        except RedisError as exc:
            raise VerificationUnavailable("Очередь проверки недоступна") from exc
