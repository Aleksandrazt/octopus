"""
Контракты переноса материалов между публикацией и её позицией трекера
"""

from typing import Annotated, Final
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# Больше публикация не хранит в плане; картинок и цитат с запасом на длинный пост
MAX_NOTES: Final = 200
MAX_FILES: Final = 1000


class MaterialImage(BaseModel):
    """
    Картинка одной стороны, которой нет у другой
    """

    model_config = ConfigDict(from_attributes=True)

    id_: UUID
    caption: str | None
    content_url: str


class MaterialQuote(BaseModel):
    """
    Цитата одной стороны, которой нет у другой
    """

    model_config = ConfigDict(from_attributes=True)

    id_: UUID
    text: str
    source: str | None


class ReadMaterials(BaseModel):
    """
    Материалы публикации, которых ещё нет у её позиции трекера, или наоборот

    past_pass — номер прошлого раза с единицы: публикация обменивается заметками с ним,
    а не с нынешним.
    """

    model_config = ConfigDict(from_attributes=True)

    item_id: UUID
    item_title: str
    past_pass: int | None
    images: list[MaterialImage]
    quotes: list[MaterialQuote]
    notes: list[str]


class ChosenMaterials(BaseModel):
    """
    Что перенести: картинки и цитаты по UUID, заметки — по тексту
    """

    images: Annotated[list[UUID], Field(max_length=MAX_FILES)] = []
    quotes: Annotated[list[UUID], Field(max_length=MAX_FILES)] = []
    notes: Annotated[list[str], Field(max_length=MAX_NOTES)] = []


class AddedMaterials(BaseModel):
    """
    Сколько добавлено и сколько другая сторона не приняла
    """

    model_config = ConfigDict(from_attributes=True)

    images: int
    quotes: int
    notes: int
    rejected: int
