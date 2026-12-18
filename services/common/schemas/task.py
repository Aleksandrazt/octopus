"""
Контракт фоновой задачи
"""

from collections.abc import Mapping
from typing import Final, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, JsonValue, model_validator

from services.common.constant.enums import TaskStatus
from services.common.queue_contract import WorkerTask

# Аргумент, которым пользователь подтверждает операцию записи
CONFIRMED_FIELD: Final = "confirmed"
# Команды, меняющие репозиторий, файлы .env или наборы Credentials
CONFIRMED_TASKS: Final = frozenset(
    {
        WorkerTask.GIT_WRITE,
        WorkerTask.PROJECT_ENV_SET,
        WorkerTask.PROJECT_ENV_CAPTURE,
        WorkerTask.PROJECT_ENV_APPLY,
    }
)
CONFIRMATION_REQUIRED: Final = "Операция {type} меняет данные: передай confirmed: true"


def check_confirmation(task_type: str, arguments: Mapping[str, JsonValue]) -> None:
    """
    Отклоняет команду записи без явного подтверждения пользователя в аргументах
    """
    if task_type in CONFIRMED_TASKS and arguments.get(CONFIRMED_FIELD) is not True:
        raise ValueError(CONFIRMATION_REQUIRED.format(type=task_type))


class TaskInput(BaseModel):
    """
    Параметры создания задачи: только команды, которые исполняет Worker
    """

    type: WorkerTask
    input: dict[str, JsonValue]

    @model_validator(mode="after")
    def require_confirmation(self) -> Self:
        """
        Проверяет подтверждение команды записи
        """
        check_confirmation(self.type, self.input)
        return self


class Task(BaseModel):
    """
    Команда воркеру с идентификатором и аргументами

    Тип не сужается до WorkerTask: так читаются сохранённые команды прежних версий,
    а Worker сам отвечает ошибкой на неизвестный тип.
    """

    id: UUID
    type: str = Field(min_length=1)
    input: dict[str, JsonValue]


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
