"""
Конфигурация внешних границ Development
"""

from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import optional_url, secret_setting

BITRIX_WEBHOOK_SECRET: Final = "bitrix.webhook_url"
# Запасной источник вебхука, если в Credentials нет записи bitrix.webhook_url
WEBHOOK_VARIABLE: Final = "BITRIX_WEBHOOK_URL"


@dataclass(frozen=True, slots=True)
class DevelopmentConfig:
    """
    Хранит настройки HTTP-подключений сервиса

    Пустой credentials_url выключает связь с Credentials: вебхук Битрикс24 берётся
    только из окружения, остальной сервис работает как обычно.
    """

    credentials_url: str = ""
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
        return cls(credentials_url=optional_url("CREDENTIALS_URL"), credentials_token=token)
