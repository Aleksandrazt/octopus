"""
Конфигурация хранилища изображений и связи с Diary
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

DEFAULT_FILES_DIR: Final = "/var/lib/conductor/files"
DEFAULT_MAX_IMAGE_BYTES: Final = 20 * 1024 * 1024
DEFAULT_MAX_IMPORT_BYTES: Final = 20 * 1024 * 1024
DIARY_HTTP_TIMEOUT: Final = 30


def positive_bytes(name: str, default: int) -> int:
    """
    Прочитать положительный размер в байтах из переменной окружения
    """
    value = int(os.getenv(name) or default)
    if value <= 0:
        raise ValueError(f"{name} должен быть больше нуля")
    return value


@dataclass(frozen=True, slots=True)
class TrackerConfig:
    """
    Каталог файлов, ограничения размера и адрес Diary; без адреса записи в дневник не пишутся
    """

    files_dir: Path
    max_image_bytes: int
    max_import_bytes: int
    diary_url: str

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(
            Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR),
            positive_bytes("MAX_IMAGE_BYTES", DEFAULT_MAX_IMAGE_BYTES),
            positive_bytes("MAX_IMPORT_BYTES", DEFAULT_MAX_IMPORT_BYTES),
            os.getenv("DIARY_URL", "").strip().rstrip("/"),
        )
