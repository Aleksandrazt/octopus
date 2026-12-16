"""
Конфигурация внешних границ Development
"""

import os
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import secret_setting

DEFAULT_CREDENTIALS_URL: Final = "http://credentials:8000"
# Запасной источник вебхука, если в Credentials нет записи bitrix.webhook_url
WEBHOOK_VARIABLE: Final = "BITRIX_WEBHOOK_URL"


@dataclass(frozen=True, slots=True)
class DevelopmentConfig:
    """
    Хранит настройки HTTP-подключений сервиса
    """

    credentials_url: str = DEFAULT_CREDENTIALS_URL
    credentials_token: str = field(default="", repr=False)

    @classmethod
    def from_env(cls) -> Self:
        """
        Загружает URL подключений при старте приложения
        """
        try:
            token = secret_setting("CREDENTIALS_TOKEN")
        except OSError:
            # secrets-init ещё не выдал токен: работает запасной вебхук из окружения
            token = ""
        return cls(
            credentials_url=os.getenv("CREDENTIALS_URL", DEFAULT_CREDENTIALS_URL),
            credentials_token=token,
        )
