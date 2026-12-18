"""
Конфигурация внешних границ Museum
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

DEFAULT_FILES_DIR: Final = "/var/lib/octopus/files"
# Фото картины с телефона в полном разрешении бывает больше 10 МБ
DEFAULT_MAX_IMAGE_BYTES: Final = 20 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class MuseumConfig:
    """
    Каталог изображений работ и предел размера одного файла
    """

    files_dir: Path
    max_image_bytes: int

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        max_bytes = int(os.getenv("MAX_IMAGE_BYTES") or DEFAULT_MAX_IMAGE_BYTES)
        if max_bytes <= 0:
            raise ValueError("MAX_IMAGE_BYTES должен быть больше нуля")
        return cls(
            files_dir=Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR),
            max_image_bytes=max_bytes,
        )
