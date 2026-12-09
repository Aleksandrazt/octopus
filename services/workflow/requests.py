"""
Модели запросов HTTP-интерфейса Workflow
"""

from typing import Final

from pydantic import BaseModel, ConfigDict, Field, HttpUrl

from services.workflow.run_types import Decision

MAX_FEEDBACK_LENGTH: Final = 8000


class RunDecision(BaseModel):
    """
    Решение пользователя для приостановленного запуска
    """

    model_config = ConfigDict(extra="forbid")
    decision: Decision


class CompletionRequest(BaseModel):
    """
    Данные о PR/MR, созданном пользователем после завершения разработки
    """

    pull_request_url: HttpUrl


class ReviewRequest(BaseModel):
    """
    Замечания для исправления перед повторной проверкой
    """

    feedback: str = Field(default="", max_length=MAX_FEEDBACK_LENGTH)
