"""
Перечисления планируемых покупок
"""

from enum import StrEnum


class WishStatus(StrEnum):
    """
    Состояние планируемой покупки
    """

    PLANNED = "planned"
    IN_PROGRESS = "in_progress"
    PURCHASED = "purchased"
    CANCELLED = "cancelled"


class WishPriority(StrEnum):
    """
    Приоритет покупки; порядок объявления задаёт порядок сортировки в PostgreSQL
    """

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
