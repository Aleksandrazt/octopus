"""
Конфигурация внешних границ Museum
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

from services.common.config import files_dir, positive_int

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
        return cls(
            files_dir=files_dir(),
            max_image_bytes=positive_int("MAX_IMAGE_BYTES", DEFAULT_MAX_IMAGE_BYTES),
        )
