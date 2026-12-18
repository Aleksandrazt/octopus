"""
Репозиторий очереди фоновых задач Redis
"""

import json
from collections.abc import Awaitable
from typing import Final, cast
from uuid import UUID

from pydantic import ValidationError
from redis.asyncio import Redis

from services.common.config import redis_password, redis_url
from services.common.constant.enums import TaskStatus
from services.common.queue_contract import (
    ID_FIELD,
    KEY_PREFIX,
    RESULT_FIELD,
    STATUS_FIELD,
    STREAM,
    TASK_FIELD,
)
from services.common.schemas.task import Task, TaskState

PUBLISH: Final = f"""
if redis.call('EXISTS', KEYS[1]) == 0 then
    redis.call('XADD', KEYS[2], '*', '{TASK_FIELD}', ARGV[1], '{ID_FIELD}', ARGV[3])
    redis.call('HSET', KEYS[1], '{STATUS_FIELD}', ARGV[2])
end
"""


def connect_redis() -> Redis:
    """
    Создаёт клиент брокера с паролем из секрета и декодированием строковых ответов

    Пароль из адреса REDIS_URL имеет приоритет над секретом REDIS_PASSWORD.
    """
    return Redis.from_url(redis_url(), password=redis_password(), decode_responses=True)


class TaskQueueRepository:
    """
    Публикует задачи и читает состояние по общему контракту Redis
    """

    def __init__(self, client: Redis) -> None:
        """
        Принимает клиент с декодированием строковых ответов
        """
        self.client = client

    @staticmethod
    def key(task_id: UUID) -> str:
        """
        Формирует ключ состояния задачи
        """
        return f"{KEY_PREFIX}{task_id}"

    async def enqueue(self, task: Task) -> None:
        """
        Атомарно публикует команду и создаёт её состояние
        """
        # Команды Redis используют общие сигнатуры для синхронного и асинхронного клиента.
        pending = self.client.eval(
            PUBLISH,
            2,
            self.key(task.id),
            STREAM,
            task.model_dump_json(),
            TaskStatus.QUEUED,
            str(task.id),
        )
        await cast(Awaitable[object], pending)

    async def state(self, task_id: UUID) -> TaskState | None:
        """
        Загружает состояние задачи и декодирует результат
        """
        data = await cast(Awaitable[dict[str, str]], self.client.hgetall(self.key(task_id)))
        if not data:
            return None
        try:
            if RESULT_FIELD in data:
                data[RESULT_FIELD] = json.loads(data[RESULT_FIELD])
            return TaskState.model_validate({**data, "id": task_id})
        except (json.JSONDecodeError, ValidationError):
            return TaskState(
                id=task_id, status=TaskStatus.FAILED, error="Повреждены данные задачи в Redis"
            )
