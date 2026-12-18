"""
Перечисления сервиса Development
"""

from enum import StrEnum


class TaskQueue(StrEnum):
    """
    Своя очередь задачи Битрикс24: делаю сейчас, сделаю дальше или отложено
    """

    NOW = "now"
    NEXT = "next"
    PAUSED = "paused"


class TaskRole(StrEnum):
    """
    Роль владельца вебхука в задаче
    """

    RESPONSIBLE = "responsible"
    ACCOMPLICE = "accomplice"
    AUDITOR = "auditor"
    CREATOR = "creator"


class TaskSortField(StrEnum):
    """
    Поля сортировки списка задач
    """

    ID = "id"
    DEADLINE = "deadline"
    PRIORITY = "priority"
    CHANGED = "changed"
