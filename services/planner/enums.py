"""
Перечисления планов на день
"""

from enum import StrEnum


class PlanSource(StrEnum):
    """
    Откуда пришло дело: вписано вручную, взято из трекера, публикаций, регулярного дела
    или поставлено дневником, например заполнить крепатуру на следующий день после тренировки
    """

    MANUAL = "manual"
    TRACKER = "tracker"
    PUBLICATION = "publication"
    ROUTINE = "routine"
    DIARY = "diary"


class Frequency(StrEnum):
    """
    Единица повторения регулярного дела: дни, недели или месяцы
    """

    DAILY = "daily"
    WEEKLY = "weekly"
    MONTHLY = "monthly"
