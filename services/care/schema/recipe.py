"""
Контракты API рецептов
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

from services.care.schema.fields import Search, Title
from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField

MAX_INGREDIENTS: Final = 100
MAX_STEPS: Final = 100

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Amount = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
Servings = Annotated[int, Field(ge=1, le=100)]
Minutes = Annotated[int, Field(ge=1, le=10_000)]


class Ingredient(BaseModel):
    """
    Продукт рецепта и его количество, например «Мука» и «200 г»
    """

    name: Title
    amount: Amount = ""


Ingredients = Annotated[list[Ingredient], Field(max_length=MAX_INGREDIENTS)]
Steps = Annotated[list[Text], Field(max_length=MAX_STEPS)]


class RecipeFields(BaseModel):
    """
    Необязательные поля рецепта, общие для создания и изменения
    """

    description: str | None = None
    servings: Servings | None = None
    cook_minutes: Minutes | None = None


class CreateRecipe(RecipeFields):
    """
    Контракт создания рецепта
    """

    title: Title
    ingredients: Ingredients = Field(default_factory=list)
    steps: Steps = Field(default_factory=list)


class UpdateRecipe(RecipeFields):
    """
    Контракт изменения рецепта; пропущенные поля сохраняют значения, списки заменяются
    целиком
    """

    title: Title | MISSING = MISSING
    ingredients: Ingredients | MISSING = MISSING
    steps: Steps | MISSING = MISSING


class RecipeFilter(BaseModel):
    """
    Фильтры списка рецептов
    """

    search: Search | None = None


class RecipeSortField(SortField):
    """
    Поля сортировки рецептов
    """

    TITLE = "title", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)
    UPDATED_AT = "updated_at", cast(type, AwareDatetime)


class RecipeListQuery(RecipeFilter, SortedPagination[RecipeSortField]):
    """
    Параметры списка рецептов
    """

    def filters(self) -> RecipeFilter:
        """
        Выделить фильтры из параметров списка
        """
        return RecipeFilter.model_validate(self.model_dump(include=set(RecipeFilter.model_fields)))


class ReadRecipe(BaseObject):
    """
    Чтение рецепта
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    description: str | None
    servings: int | None
    cook_minutes: int | None
    ingredients: list[Ingredient]
    steps: list[str]
    created_at: datetime
    updated_at: datetime


class RecipePage(BaseModel):
    """
    Страница рецептов и курсор следующей страницы
    """

    items: list[ReadRecipe]
    next_cursor: str | None
