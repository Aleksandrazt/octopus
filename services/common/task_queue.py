"""
Репозиторий очереди фоновых задач Redis
"""

import json
from uuid import UUID

from pydantic import ValidationError
from redis.asyncio import Redis

from services.common.constant.enums import TaskStatus
from services.common.queue_contract import KEY_PREFIX, STREAM
from services.common.schemas.task import Task, TaskState

PUBLISH = """
if redis.call('EXISTS', KEYS[1]) == 0 then
    redis.call('XADD', KEYS[2], '*', 'task', ARGV[1], 'id', ARGV[3])
    redis.call('HSET', KEYS[1], 'status', ARGV[2])
end
"""


class TaskQueueRepository:
    """
    Публикует задачи и читает состояние по общему контракту Redis
    """

    def __init__(self, client: Redis):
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
        await self.client.eval(
            PUBLISH,
            2,
            self.key(task.id),
            STREAM,
            task.model_dump_json(),
            TaskStatus.QUEUED,
            str(task.id),
        )

    async def state(self, task_id: UUID) -> TaskState | None:
        """
        Загружает состояние задачи и декодирует результат
        """
        data = await self.client.hgetall(self.key(task_id))
        if not data:
            return None
        try:
            if "result" in data:
                data["result"] = json.loads(data["result"])
            return TaskState(id=task_id, **data)
        except (json.JSONDecodeError, ValidationError):
            return TaskState(
                id=task_id, status=TaskStatus.FAILED, error="Повреждены данные задачи в Redis"
            )
