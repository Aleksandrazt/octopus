"""
Модели HTTP-ответов Workflow
"""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from services.workflow.run_types import (
    Decision,
    OmittedIfNone,
    PauseReason,
    ReviewDecision,
    RunStatus,
)


class AcceptedRun(BaseModel):
    """
    Идентификатор принятого сценария
    """

    run_id: UUID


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
    decision: OmittedIfNone[Decision] = None
    review_decision: OmittedIfNone[ReviewDecision] = None
    step_index: int
    pause: OmittedIfNone[PauseReason] = None
    pause_data: OmittedIfNone[dict[str, JsonValue]] = Field(
        default=None, serialization_alias="merge"
    )
