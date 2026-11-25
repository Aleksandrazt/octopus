"""
Контракт фоновой задачи
"""

from uuid import UUID

from pydantic import BaseModel, Field, JsonValue

from services.common.constant.enums import TaskStatus


class TaskInput(BaseModel):
    """
    Описывает сообщение фоновой задачи
    """

    type: str = Field(min_length=1)
    input: dict[str, JsonValue]


class Task(TaskInput):
    """
    Команда на выполнение одного шага
    """

    id: UUID


class AcceptedTask(BaseModel):
    """
    Идентификатор принятой задачи
    """

    id: UUID


class TaskState(AcceptedTask):
    """
    Состояние задачи с результатом или причиной ошибки
    """

    status: TaskStatus
    result: JsonValue = None
    error: str | None = None
    attempts: int = 0
