"""
Вход и подтверждение запуска сценария разработки
"""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from services.development.schema.bitrix import MAX_SELECTED_COMMENTS


class StartDevelopmentRun(BaseModel):
    """
    Фиксирует проект, задачу и подтверждение работы в отдельном worktree
    """

    project_id: UUID
    bitrix_task_id: int = Field(gt=0)
    instructions: str = Field(default="", max_length=8000)
    include_description: bool = True
    comment_ids: list[int] = Field(default_factory=list, max_length=MAX_SELECTED_COMMENTS)
    confirmed: Literal[True]


class DevelopmentRunAccepted(BaseModel):
    """
    Идентификатор зарегистрированного сценария разработки
    """

    run_id: UUID
