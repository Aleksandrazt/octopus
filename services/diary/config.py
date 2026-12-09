"""
Конфигурация хранилища фотографий Diary
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

DEFAULT_FILES_DIR: Final = "/var/lib/conductor/files"
DEFAULT_MAX_PHOTO_BYTES: Final = 20 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class DiaryConfig:
    """
    Каталог фотографий и ограничение размера одного файла
    """

    files_dir: Path
    max_photo_bytes: int

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        max_photo_bytes = int(os.getenv("MAX_PHOTO_BYTES") or DEFAULT_MAX_PHOTO_BYTES)
        if max_photo_bytes <= 0:
            raise ValueError("MAX_PHOTO_BYTES должен быть больше нуля")
        return cls(Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR), max_photo_bytes)
