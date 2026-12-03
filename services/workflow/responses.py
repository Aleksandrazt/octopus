"""
Модели HTTP-ответов Workflow
"""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, JsonValue

from services.common.constant.enums import TaskStatus


class StepResponse(BaseModel):
    """
    Исход шага в HTTP-ответе
    """

    model_config = ConfigDict(from_attributes=True)
    task_id: UUID
    result: JsonValue


class RunResponse(BaseModel):
    """
    Прогресс запуска в HTTP-ответе
    """

    model_config = ConfigDict(from_attributes=True)
    run_id: UUID
    status: TaskStatus
    step: str
    task_id: UUID | None
    completed: dict[str, StepResponse]
    error: str | None
