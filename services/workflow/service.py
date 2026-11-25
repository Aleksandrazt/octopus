"""
Операции с фоновыми задачами
"""

from dataclasses import dataclass
from uuid import UUID

from services.common.constant.enums import TaskStatus
from services.common.schemas.task import AcceptedTask, Task, TaskInput, TaskState
from services.common.task_queue import TaskQueueRepository
from services.workflow.repository import RunRepository


@dataclass
class WorkflowService:
    """
    Регистрирует команды и объединяет состояния запуска и доставки
    """

    runs: RunRepository
    queue: TaskQueueRepository

    async def submit(self, task_id: UUID, body: TaskInput) -> AcceptedTask:
        """
        Регистрирует команду с проверкой повторной отправки
        """
        if not await self.runs.save(Task(id=task_id, **body.model_dump())):
            raise TaskConflict
        return AcceptedTask(id=task_id)

    async def state(self, task_id: UUID) -> TaskState:
        """
        Находит результат исполнения или состояние ожидающего запуска
        """
        data = await self.queue.state(task_id)
        if data:
            return TaskState(id=task_id, **data)
        published = await self.runs.published(task_id)
        if published is None:
            raise TaskMissing
        if published:
            raise StateUnavailable
        return TaskState(id=task_id, status=TaskStatus.QUEUED)


class TaskConflict(Exception):
    """
    Идентификатор уже закреплён за другой командой
    """


class TaskMissing(Exception):
    """
    Запуск с таким идентификатором отсутствует
    """


class StateUnavailable(Exception):
    """
    Состояние опубликованной команды недоступно
    """
