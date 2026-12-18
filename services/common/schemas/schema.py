"""
Общие схемы
"""

from functools import cache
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


class FilteredQuery[FilterT: BaseModel](BaseModel):
    """
    Миксин параметров списка: выделяет из своих полей модель фильтров FilterT

    Параметры списка наследуют модель фильтров, поэтому её поля уже проверены и
    переносятся без повторной проверки.
    """

    def filters(self) -> FilterT:
        """
        Вернуть фильтры списка без параметров пагинации и сортировки
        """
        model = filter_model(type(self))
        return model.model_construct(**{name: getattr(self, name) for name in model.model_fields})


@cache
def filter_model(query: type[BaseModel]) -> type:
    """
    Модель фильтров, которой параметризован FilteredQuery в родителях класса запроса
    """
    for base in query.__mro__:
        metadata = getattr(base, "__pydantic_generic_metadata__", None)
        if metadata and metadata["origin"] is FilteredQuery and metadata["args"]:
            return metadata["args"][0]
    raise TypeError(f"{query.__name__} не указывает модель фильтров FilteredQuery")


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
