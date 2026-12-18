"""
Конфигурация хранилища фотографий и видео Diary
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

from services.common.config import files_dir, positive_int

DEFAULT_MAX_PHOTO_BYTES: Final = 20 * 1024 * 1024
DEFAULT_MAX_VIDEO_BYTES: Final = 500 * 1024 * 1024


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
            files_dir(),
            positive_int("MAX_PHOTO_BYTES", DEFAULT_MAX_PHOTO_BYTES),
            positive_int("MAX_VIDEO_BYTES", DEFAULT_MAX_VIDEO_BYTES),
        )
