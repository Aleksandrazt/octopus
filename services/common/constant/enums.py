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
    # Сервис отключён на стенде: адрес не задан, Gateway его не вызывает
    DISABLED = "disabled"


class TaskStatus(StrEnum):
    """
    Состояние фоновой задачи
    """

    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class SortDirection(StrEnum):
    """
    Направление сортировки списка
    """

    ASC = "asc"
    DESC = "desc"


class Service(StrEnum):
    """
    Сервисы, адреса которых настраиваются в окружении
    """

    DEVELOPMENT = "development"
    WORKFLOW = "workflow"
    PUBLICATIONS = "publications"
    DIARY = "diary"
    WISHLIST = "wishlist"
    NOTES = "notes"
    MUSEUM = "museum"
    MOODBOARDS = "moodboards"
    CARE = "care"
    TRACKER = "tracker"
    CREDENTIALS = "credentials"
    EXECUTION_WORKER = "execution-worker"
    TASK_MANAGER = "task-manager"
    ROADMAP = "roadmap"
    PLANNER = "planner"
    TELEGRAM = "telegram"
    EXPORTER = "exporter"
    ACHIEVEMENTS = "achievements"
