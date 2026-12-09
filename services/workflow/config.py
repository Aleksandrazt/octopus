"""
Параметры запуска Workflow
"""

import os
from dataclasses import dataclass
from typing import Final, Self

NOTIFICATION_HTTP_TIMEOUT: Final = 5


@dataclass(frozen=True, slots=True)
class WorkflowConfig:
    """
    Хранит адрес доставки уведомлений на время работы сервиса
    """

    notifications_url: str

    @classmethod
    def from_env(cls) -> Self:
        """
        Считывает конфигурацию доставки уведомлений
        """
        return cls(os.getenv("NOTIFICATIONS_URL", "").strip().rstrip("/"))
