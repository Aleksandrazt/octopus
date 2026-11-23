"""
Общие схемы
"""

from uuid import UUID

from pydantic import BaseModel, Field


class BaseObject(BaseModel):
    """
    Базовое представление сущности
    """

    id_: UUID


class CursorPagination(BaseModel):
    """
    Параметры курсорной пагинации
    """

    cursor: str | None = Field(default=None, min_length=1, max_length=2048)
    limit: int = Field(default=20, ge=1, le=100)
