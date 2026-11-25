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


class TaskStatus(StrEnum):
    """
    Состояние фоновой задачи
    """

    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
