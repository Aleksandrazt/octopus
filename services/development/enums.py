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
