"""
Параметры запуска Workflow
"""

import os
from dataclasses import dataclass

NOTIFICATION_HTTP_TIMEOUT = 5


@dataclass(frozen=True)
class WorkflowConfig:
    """
    Хранит адрес доставки уведомлений на время работы сервиса
    """

    notifications_url: str

    @classmethod
    def from_env(cls) -> "WorkflowConfig":
        """
        Считывает конфигурацию доставки уведомлений
        """
        return cls(os.getenv("NOTIFICATIONS_URL", "").strip().rstrip("/"))
