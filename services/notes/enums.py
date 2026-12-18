"""
Перечисления заметок, идей и долгосрочных планов
"""

from enum import StrEnum


class NoteKind(StrEnum):
    """
    Вид записи: заметка, идея или долгосрочный план (цель)
    """

    NOTE = "note"
    IDEA = "idea"
    GOAL = "goal"


class GoalStatus(StrEnum):
    """
    Состояние долгосрочного плана
    """

    ACTIVE = "active"
    PAUSED = "paused"
    DONE = "done"


class Horizon(StrEnum):
    """
    Горизонт долгосрочного плана; порядок объявления задаёт порядок сортировки в PostgreSQL
    """

    MONTH = "month"
    QUARTER = "quarter"
    YEAR = "year"
    SOMEDAY = "someday"
