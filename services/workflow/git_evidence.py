"""
Данные исходного слияния для проверки в Worker
"""

from uuid import UUID

from pydantic import BaseModel, Field


class MergeEvidence(BaseModel):
    """
    Проект, ветки и коммиты, зафиксированные при конфликте
    """

    project_id: UUID
    source_branch: str = Field(min_length=1)
    target_branch: str = Field(min_length=1)
    source_commit: str = Field(pattern=r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")
    target_commit: str = Field(pattern=r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")
