"""
Перечисления доступные везде
"""

from enum import StrEnum


class Status(StrEnum):
    """
    Возможные статусы
    """

    OK = "ok"
    ERROR = "error"
