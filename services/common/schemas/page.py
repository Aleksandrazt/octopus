"""
Граница страницы результатов
"""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class PageKey[IdT]:
    """
    Значения последней записи предыдущей страницы
    """

    id: IdT
    value: object | None = None
