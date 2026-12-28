"""
Конфигурация внешних границ Publications
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

from services.common.config import optional_url

DEFAULT_FILES_DIR: Final = "/var/lib/octopus/files"
# Не меньше предела кадра Tracker (MAX_IMAGE_BYTES), иначе кадры не попадут в заготовку
DEFAULT_MAX_ILLUSTRATION_BYTES: Final = 20 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class PublicationsConfig:
    """
    Каталог иллюстраций, предел их размера и подключение к Diary
    """

    files_dir: Path
    max_illustration_bytes: int
    diary_url: str

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        max_bytes = int(os.getenv("MAX_ILLUSTRATION_BYTES") or DEFAULT_MAX_ILLUSTRATION_BYTES)
        if max_bytes <= 0:
            raise ValueError("MAX_ILLUSTRATION_BYTES должен быть больше нуля")
        return cls(
            files_dir=Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR),
            max_illustration_bytes=max_bytes,
            diary_url=optional_url("DIARY_URL"),
        )
