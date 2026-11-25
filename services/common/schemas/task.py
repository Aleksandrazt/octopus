"""
Контракт фоновой задачи
"""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, JsonValue

from services.common.constant.enums import TaskStatus


class TaskInput(BaseModel):
    """
    Параметры создания задачи
    """

    type: str = Field(min_length=1)
    input: dict[str, JsonValue]


class Task(TaskInput):
    """
    Команда воркеру с идентификатором и аргументами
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


class TaskSuccess(BaseModel):
    """
    Результат успешного исполнения команды
    """

    status: Literal[TaskStatus.SUCCEEDED] = TaskStatus.SUCCEEDED
    result: JsonValue


class TaskFailure(BaseModel):
    """
    Причина отказа при исполнении команды
    """

    status: Literal[TaskStatus.FAILED] = TaskStatus.FAILED
    error: str
