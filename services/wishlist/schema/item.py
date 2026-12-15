"""
Контракты API планируемых покупок
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Self, cast

from pydantic import (
    MISSING,
    AfterValidator,
    AnyHttpUrl,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    model_validator,
)

from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField
from services.wishlist.enums import WishPriority, WishStatus

HTTP_URL = TypeAdapter(AnyHttpUrl)

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Category = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Currency = Annotated[str, StringConstraints(to_upper=True, pattern=r"^[A-Za-z]{3}$")]
HttpLink = Annotated[str, AfterValidator(lambda value: str(HTTP_URL.validate_python(value)))]
Price = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]
Search = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class WishFields(BaseModel):
    """
    Необязательные поля покупки, общие для создания и изменения
    """

    description: str | None = None
    url: HttpLink | None = None
    price: Price | None = None
    currency: Currency | None = None
    category: Category | None = None
    target_date: date | None = None
    purchased_at: date | None = None


class CreateWish(WishFields):
    """
    Контракт создания покупки
    """

    title: Title
    priority: WishPriority = WishPriority.MEDIUM
    status: WishStatus = WishStatus.PLANNED

    @model_validator(mode="after")
    def price_has_currency(self) -> Self:
        """
        Потребовать валюту для указанной цены
        """
        if self.price is not None and self.currency is None:
            raise ValueError("Для цены укажите валюту")
        return self


class UpdateWish(WishFields):
    """
    Контракт изменения покупки; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    title: Title | MISSING = MISSING
    priority: WishPriority | MISSING = MISSING
    status: WishStatus | MISSING = MISSING


class WishFilter(BaseModel):
    """
    Фильтры списка покупок
    """

    status: list[WishStatus] | None = None
    priority: list[WishPriority] | None = None
    category: Category | None = None
    search: Search | None = None


class WishSortField(SortField):
    """
    Поля сортировки покупок и типы их значений в курсоре
    """

    TITLE = "title", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)
    PRIORITY = "priority", WishPriority
    PRICE = "price", str, "price_order"
    CATEGORY = "category", str, "category_rank"


class WishListQuery(WishFilter, SortedPagination[WishSortField]):
    """
    Параметры списка покупок
    """

    def filters(self) -> WishFilter:
        """
        Выделить фильтры из параметров списка
        """
        return WishFilter.model_validate(self.model_dump(include=set(WishFilter.model_fields)))


class ReadWish(BaseObject):
    """
    Чтение покупки
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    description: str | None
    url: str | None
    price: Decimal | None
    currency: str | None
    category: str | None
    priority: WishPriority
    status: WishStatus
    target_date: date | None
    purchased_at: date | None
    created_at: datetime
    updated_at: datetime


class WishPage(BaseModel):
    """
    Страница покупок и курсор следующей страницы
    """

    items: list[ReadWish]
    next_cursor: str | None


class CategoryUsage(BaseModel):
    """
    Категория и число покупок в ней
    """

    name: str
    count: int


class CurrencyTotal(BaseModel):
    """
    Сумма цен и число покупок с ценой в одной валюте
    """

    currency: str
    total: Decimal
    count: int
