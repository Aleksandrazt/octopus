"""
Перечисления планов на день
"""

from enum import StrEnum


class PlanSource(StrEnum):
    """
    Откуда пришло дело: вписано вручную, взято из трекера, публикаций или регулярного дела
    """

    MANUAL = "manual"
    TRACKER = "tracker"
    PUBLICATION = "publication"
    ROUTINE = "routine"


class Frequency(StrEnum):
    """
    Единица повторения регулярного дела: дни, недели или месяцы
    """

    DAILY = "daily"
    WEEKLY = "weekly"
    MONTHLY = "monthly"
