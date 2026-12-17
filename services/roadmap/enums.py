"""
Перечисления пунктов плана
"""

from enum import StrEnum


class ItemStatus(StrEnum):
    """
    Состояние пункта плана
    """

    PLANNED = "planned"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    CANCELLED = "cancelled"


class ItemPriority(StrEnum):
    """
    Приоритет пункта; порядок объявления задаёт порядок сортировки в PostgreSQL
    """

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
