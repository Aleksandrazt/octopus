"""
Общие схемы
"""

from uuid import UUID

from pydantic import BaseModel, Field

from services.common.constant.enums import SortDirection
from services.common.schemas.sorting import SortField, SortSpec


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


class SortedPagination[FieldT: SortField](CursorPagination):
    """
    Параметры курсорной пагинации с необязательной сортировкой
    """

    sort_by: FieldT | None = None
    direction: SortDirection = SortDirection.ASC

    def sort(self) -> SortSpec[FieldT] | None:
        """
        Вернуть сортировку запроса или None для порядка по UUID
        """
        if self.sort_by is None:
            return None
        return SortSpec[type(self.sort_by)](field=self.sort_by, direction=self.direction)


class DeletedRecords(BaseModel):
    """
    Количество удалённых записей
    """

    deleted: int


class CreatedRecord(BaseModel):
    """
    Идентификатор созданной записи
    """

    id: UUID
