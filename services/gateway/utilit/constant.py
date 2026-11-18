"""
Константы, используемые в сервисах
"""

from enum import StrEnum
from os import environ as env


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


SERVICE_URLS = {service: env[f"{service.name}_URL"] for service in Service}
