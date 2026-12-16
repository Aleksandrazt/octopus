"""
Модели HTTP-ответов Workflow
"""

from datetime import datetime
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


class RunSummary(BaseModel):
    """
    Краткая запись истории запуска разработки
    """

    run_id: UUID
    created_at: datetime
    status: RunStatus
    step: str
    project_id: UUID
    bitrix_task_id: int
    title: str = ""


class CompletionDescription(BaseModel):
    """
    Текст для ручного закрытия задачи разработки
    """

    description: str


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
    # Сведения о задаче есть только у запусков разработки
    project_id: OmittedIfNone[UUID] = None
    bitrix_task_id: OmittedIfNone[int] = None
    title: OmittedIfNone[str] = None
