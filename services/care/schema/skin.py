"""
Контракты API расписания ухода за кожей и средств
"""

from datetime import datetime
from typing import Annotated, Final, cast

from pydantic import (
    MISSING,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
)

from services.care.enums import CarePeriod
from services.care.schema.fields import Search, Title
from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField

# Шагов в одном уходе (утро или вечер дня) не бывает больше
MAX_STEPS: Final = 30

Purpose = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class StepInput(BaseModel):
    """
    Шаг ухода: что нанести и выделить ли его как особое средство дня
    """

    title: Title
    accent: bool = False


class ReplaceSteps(BaseModel):
    """
    Новый порядок шагов ухода целиком: прежние шаги заменяются
    """

    steps: list[StepInput] = Field(max_length=MAX_STEPS)


class ReadStep(BaseObject):
    """
    Шаг ухода
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    accent: bool


class ReadSlot(BaseModel):
    """
    Уход в день недели утром или вечером
    """

    weekday: int
    period: CarePeriod
    steps: list[ReadStep]


class SkinSchedule(BaseModel):
    """
    Расписание ухода на неделю: по два ухода на каждый день
    """

    slots: list[ReadSlot]


class ProductFields(BaseModel):
    """
    Необязательные поля средства, общие для создания и изменения
    """

    purpose: Purpose | None = None
    notes: str | None = None


class CreateProduct(ProductFields):
    """
    Контракт создания средства
    """

    title: Title
    in_use: bool = True


class UpdateProduct(ProductFields):
    """
    Контракт изменения средства; пропущенные поля сохраняют значения
    """

    title: Title | MISSING = MISSING
    in_use: bool | MISSING = MISSING


class ProductFilter(BaseModel):
    """
    Фильтры списка средств
    """

    in_use: bool | None = None
    search: Search | None = None


class ProductSortField(SortField):
    """
    Поля сортировки средств
    """

    TITLE = "title", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)


class ProductListQuery(ProductFilter, SortedPagination[ProductSortField]):
    """
    Параметры списка средств
    """

    def filters(self) -> ProductFilter:
        """
        Выделить фильтры из параметров списка
        """
        return ProductFilter.model_validate(
            self.model_dump(include=set(ProductFilter.model_fields))
        )


class ReadProduct(BaseObject):
    """
    Чтение средства
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    purpose: str | None
    notes: str | None
    in_use: bool
    created_at: datetime
    updated_at: datetime


class ProductPage(BaseModel):
    """
    Страница средств и курсор следующей страницы
    """

    items: list[ReadProduct]
    next_cursor: str | None
