"""
Перечисления личного музея
"""

from enum import StrEnum


class WorkKind(StrEnum):
    """
    Вид работы; порядок объявления задаёт порядок сортировки в PostgreSQL
    """

    PAINTING = "painting"
    PHOTO = "photo"
    DRAWING = "drawing"
    SCULPTURE = "sculpture"
    OTHER = "other"
