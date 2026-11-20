"""
Общие схемы
"""

from uuid import UUID

from pydantic import BaseModel, Field


class BaseObject(BaseModel):
    """
    Базовое представление проекта
    """

    id_: UUID


class CursorPagination(BaseModel):
    """
    Курсорная пагинация по идентификатору
    """

    last: UUID | None = None
    limit: int = Field(default=20, ge=1, le=100)
