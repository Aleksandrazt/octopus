"""
Ошибки и контракт Publications, на которые опираются сервисы-потребители
"""

from collections.abc import Sequence
from typing import Protocol
from uuid import UUID

__all__ = [
    "ExistingPublications",
    "IllustrationRejectedError",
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


class ExistingPublications(Protocol):
    """
    Проверка, какие заготовки ещё есть в Publications
    """

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из заготовок, которые ещё есть
        """
        ...
