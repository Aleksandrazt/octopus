"""
Перечисления доступные везде
"""

from enum import Enum


class Status(Enum):
    """
    Возможные статусы
    """

    ok = "ok"
    error = "error"
