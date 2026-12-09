"""
Конфигурация внешних границ Development
"""

import os
from dataclasses import dataclass, field
from typing import Final, Self

DEFAULT_WORKFLOW_URL: Final = "http://workflow:8000"


@dataclass(frozen=True, slots=True)
class DevelopmentConfig:
    """
    Хранит настройки HTTP-подключений сервиса
    """

    bitrix_webhook_url: str = field(repr=False)
    workflow_url: str

    @classmethod
    def from_env(cls) -> Self:
        """
        Загружает URL подключений при старте приложения
        """
        return cls(
            os.getenv("BITRIX_WEBHOOK_URL", ""), os.getenv("WORKFLOW_URL", DEFAULT_WORKFLOW_URL)
        )
