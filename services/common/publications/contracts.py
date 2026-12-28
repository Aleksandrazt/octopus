"""
Ошибки и контракт Publications, на которые опираются сервисы-потребители
"""

from collections.abc import Sequence
from typing import Protocol
from uuid import UUID

from pydantic import BaseModel, Field

__all__ = [
    "ExistingPublications",
    "IllustrationRejectedError",
    "PlanPointRejectedError",
    "PublicationImage",
    "PublicationMaterials",
    "PublicationNotFoundError",
    "PublicationPoint",
    "PublicationQuote",
    "PublicationsUnavailableError",
    "QuoteRejectedError",
]


class PublicationsUnavailableError(Exception):
    """
    Publications недоступен или отклонил запрос; заготовку можно создать позже
    """


class IllustrationRejectedError(Exception):
    """
    Publications не принял картинку: файл слишком большой или неподходящего формата
    """


class QuoteRejectedError(Exception):
    """
    Publications не принял цитату: например, она длиннее его лимита
    """


class PlanPointRejectedError(Exception):
    """
    Publications не принял пункт плана: например, план уже полон
    """


class PublicationNotFoundError(LookupError):
    """
    Публикации или её картинки в Publications нет
    """


class PublicationImage(BaseModel):
    """
    Картинка публикации: описание и адрес файла
    """

    id_: UUID
    content_type: str
    size: int
    caption: str | None
    content_url: str
    # Publications до этого поля его не отдаёт
    source_key: str | None = None


class PublicationQuote(BaseModel):
    """
    Цитата публикации
    """

    id_: UUID
    text: str
    source: str | None


class PublicationPoint(BaseModel):
    """
    Пункт плана публикации
    """

    text: str


class PublicationMaterials(BaseModel):
    """
    Материалы публикации, которые можно вернуть в её источник
    """

    source_key: str | None
    plan: list[PublicationPoint] = Field(default_factory=list)
    illustrations: list[PublicationImage]
    quotes: list[PublicationQuote]


class ExistingPublications(Protocol):
    """
    Проверка, какие заготовки ещё есть в Publications
    """

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из заготовок, которые ещё есть
        """
        ...
