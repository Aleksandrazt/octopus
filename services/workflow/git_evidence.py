"""
Данные исходного слияния для проверки в Worker
"""

from typing import Annotated, Final
from uuid import UUID

from pydantic import BaseModel, Field

COMMIT_SHA_PATTERN: Final = r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$"

CommitSha = Annotated[str, Field(pattern=COMMIT_SHA_PATTERN)]


class MergeEvidence(BaseModel):
    """
    Проект, ветки и коммиты, зафиксированные при конфликте
    """

    project_id: UUID
    source_branch: str = Field(min_length=1)
    target_branch: str = Field(min_length=1)
    source_commit: CommitSha
    target_commit: CommitSha
