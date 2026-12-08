"""
Модели запросов HTTP-интерфейса Workflow
"""

from pydantic import BaseModel, ConfigDict

from services.workflow.run_types import Decision


class RunDecision(BaseModel):
    """
    Решение пользователя для приостановленного запуска
    """

    model_config = ConfigDict(extra="forbid")
    decision: Decision
