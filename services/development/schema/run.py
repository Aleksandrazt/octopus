"""
Вход и подтверждение запуска сценария разработки
"""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class StartDevelopmentRun(BaseModel):
    """
    Фиксирует проект, задачу и подтверждение работы в отдельном worktree
    """

    project_id: UUID
    bitrix_task_id: int = Field(gt=0)
    instructions: str = Field(default="", max_length=8000)
    confirmed: Literal[True]


class DevelopmentRunAccepted(BaseModel):
    """
    Идентификатор зарегистрированного сценария разработки
    """

    run_id: UUID
