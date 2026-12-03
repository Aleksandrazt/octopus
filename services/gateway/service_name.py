"""
Константы, используемые в сервисах
"""

from enum import StrEnum


class Service(StrEnum):
    """
    Сервисы
    """

    DEVELOPMENT = "development"
    WORKFLOW = "workflow"
    PUBLICATIONS = "publications"
    DIARY = "diary"
    WISHLIST = "wishlist"
    CREDENTIALS = "credentials"
    EXECUTION_WORKER = "execution-worker"
    TASK_MANAGER = "task-manager"
    NOTIFICATIONS = "notifications"
