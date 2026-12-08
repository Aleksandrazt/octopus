"""
Модели HTTP-ответов Workflow
"""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from services.workflow.run_types import Decision, PauseReason, RunStatus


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
    status: RunStatus
    step: str
    task_id: UUID | None
    completed: dict[str, StepResponse]
    error: str | None
    decision: Decision | None = Field(default=None, exclude_if=lambda value: value is None)
    step_index: int
    pause: PauseReason | None = Field(default=None, exclude_if=lambda value: value is None)
    pause_data: dict[str, JsonValue] | None = Field(
        default=None, serialization_alias="merge", exclude_if=lambda value: value is None
    )
