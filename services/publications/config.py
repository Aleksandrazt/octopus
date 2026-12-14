"""
Конфигурация внешних границ Publications
"""

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final, Self

from services.common.ai.base import AIProvider
from services.common.config import secret_setting

DEFAULT_FILES_DIR: Final = "/var/lib/conductor/files"
DEFAULT_MAX_ILLUSTRATION_BYTES: Final = 10 * 1024 * 1024
DEFAULT_CREDENTIALS_URL: Final = "http://credentials:8000"
MODEL_VARIABLES: Final = {AIProvider.OPENAI: "OPENAI_MODEL", AIProvider.DEEPSEEK: "DEEPSEEK_MODEL"}


@dataclass(frozen=True, slots=True)
class PublicationsConfig:
    """
    Каталог иллюстраций, подключение к Credentials, Telegram и модели AI
    """

    files_dir: Path
    max_illustration_bytes: int
    credentials_url: str
    credentials_token: str = field(repr=False)
    telegram_api_id: int | None
    models: dict[AIProvider, str]

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        max_bytes = int(os.getenv("MAX_ILLUSTRATION_BYTES") or DEFAULT_MAX_ILLUSTRATION_BYTES)
        if max_bytes <= 0:
            raise ValueError("MAX_ILLUSTRATION_BYTES должен быть больше нуля")
        api_id = os.getenv("TELEGRAM_API_ID")
        return cls(
            files_dir=Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR),
            max_illustration_bytes=max_bytes,
            credentials_url=os.getenv("CREDENTIALS_URL", DEFAULT_CREDENTIALS_URL),
            credentials_token=secret_setting("CREDENTIALS_TOKEN"),
            telegram_api_id=int(api_id) if api_id else None,
            models={
                provider: model
                for provider, variable in MODEL_VARIABLES.items()
                if (model := os.getenv(variable))
            },
        )
