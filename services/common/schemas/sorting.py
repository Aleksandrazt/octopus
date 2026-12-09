"""
Поля и направление сортировки списков
"""

from enum import StrEnum
from typing import Self

from pydantic import BaseModel

from services.common.constant.enums import SortDirection


class SortField(StrEnum):
    """
    Базовое перечисление колонок сортировки с типом значения для курсора

    Наследник объявляет члены парой «имя поля, тип значения». Третий элемент задаёт
    атрибут модели без NULL, если поле API сортируется по другой колонке.
    """

    value_type: type
    attribute: str

    def __new__(cls, field: str, value_type: type, attribute: str | None = None) -> Self:
        """
        Связать имя поля, тип значения и атрибут модели для сортировки
        """
        member = str.__new__(cls, field)
        member._value_ = field
        member.value_type = value_type
        member.attribute = attribute or field
        return member


class SortSpec[FieldT: SortField](BaseModel):
    """
    Поле и направление сортировки списка
    """

    field: FieldT
    direction: SortDirection = SortDirection.ASC

    @property
    def descending(self) -> bool:
        """
        Сообщить, отсортирован ли список по убыванию
        """
        return self.direction == SortDirection.DESC
