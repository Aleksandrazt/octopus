"""
Конфигурация хранилища фотографий и видео Diary
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

DEFAULT_FILES_DIR: Final = "/var/lib/conductor/files"
DEFAULT_MAX_PHOTO_BYTES: Final = 20 * 1024 * 1024
DEFAULT_MAX_VIDEO_BYTES: Final = 500 * 1024 * 1024


def positive_bytes(name: str, default: int) -> int:
    """
    Прочитать положительный размер в байтах из переменной окружения
    """
    value = int(os.getenv(name) or default)
    if value <= 0:
        raise ValueError(f"{name} должен быть больше нуля")
    return value


@dataclass(frozen=True, slots=True)
class DiaryConfig:
    """
    Каталог файлов и ограничения размера одной фотографии и одного видео
    """

    files_dir: Path
    max_photo_bytes: int
    max_video_bytes: int

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(
            Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR),
            positive_bytes("MAX_PHOTO_BYTES", DEFAULT_MAX_PHOTO_BYTES),
            positive_bytes("MAX_VIDEO_BYTES", DEFAULT_MAX_VIDEO_BYTES),
        )
