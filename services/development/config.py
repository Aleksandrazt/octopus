"""
Конфигурация внешних границ Development
"""

import os
from dataclasses import dataclass, field


@dataclass(frozen=True)
class DevelopmentConfig:
    """
    Хранит настройки HTTP-подключений сервиса
    """

    bitrix_webhook_url: str = field(repr=False)
    workflow_url: str

    @classmethod
    def from_env(cls) -> "DevelopmentConfig":
        """
        Загружает URL подключений при старте приложения
        """
        return cls(
            os.getenv("BITRIX_WEBHOOK_URL", ""), os.getenv("WORKFLOW_URL", "http://workflow:8000")
        )
