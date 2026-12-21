"""
Конфигурация хранилищ кадров и фильмов, ffmpeg, связи с Diary и Publications и часового пояса
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self
from zoneinfo import ZoneInfo

from services.common.clock import DEFAULT_TIME_ZONE, time_zone_from_env
from services.common.config import optional_url
from services.common.timeouts import seconds
from services.tracker.ffmpeg import DEFAULT_CONVERT_SECONDS, DEFAULT_PROBE_SECONDS

DEFAULT_FILES_DIR: Final = "/var/lib/octopus/files"
DEFAULT_MAX_IMAGE_BYTES: Final = 20 * 1024 * 1024
DEFAULT_MAX_IMPORT_BYTES: Final = 20 * 1024 * 1024
# Фильмы и сериалы лежат отдельно от кадров: этот каталог не попадает в резервную копию
DEFAULT_MEDIA_DIR: Final = "/var/lib/octopus/media"
DEFAULT_MAX_VIDEO_BYTES: Final = 100 * 1024**3
DEFAULT_MAX_DOCUMENT_BYTES: Final = 1024**3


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
    Каталоги файлов, ограничения размера, ffmpeg, адреса Diary и Publications и пояс

    Без адреса связь с Diary или Publications выключена. Часовой пояс задаёт
    «сегодня» для дат начала и окончания: контейнер живёт в UTC.
    """

    files_dir: Path
    max_image_bytes: int
    max_import_bytes: int
    diary_url: str
    publications_url: str = ""
    media_dir: Path = Path(DEFAULT_MEDIA_DIR)
    max_video_bytes: int = DEFAULT_MAX_VIDEO_BYTES
    max_document_bytes: int = DEFAULT_MAX_DOCUMENT_BYTES
    ffprobe: str = "ffprobe"
    ffmpeg: str = "ffmpeg"
    ffprobe_seconds: int = DEFAULT_PROBE_SECONDS
    ffmpeg_seconds: int = DEFAULT_CONVERT_SECONDS
    time_zone: ZoneInfo = ZoneInfo(DEFAULT_TIME_ZONE)

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(
            Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR),
            positive_bytes("MAX_IMAGE_BYTES", DEFAULT_MAX_IMAGE_BYTES),
            positive_bytes("MAX_IMPORT_BYTES", DEFAULT_MAX_IMPORT_BYTES),
            optional_url("DIARY_URL"),
            optional_url("PUBLICATIONS_URL"),
            Path(os.getenv("MEDIA_DIR") or DEFAULT_MEDIA_DIR),
            positive_bytes("MAX_VIDEO_BYTES", DEFAULT_MAX_VIDEO_BYTES),
            positive_bytes("MAX_DOCUMENT_BYTES", DEFAULT_MAX_DOCUMENT_BYTES),
            os.getenv("FFPROBE") or "ffprobe",
            os.getenv("FFMPEG") or "ffmpeg",
            seconds("FFPROBE_SECONDS", DEFAULT_PROBE_SECONDS),
            seconds("FFMPEG_SECONDS", DEFAULT_CONVERT_SECONDS),
            time_zone_from_env("TRACKER_TIMEZONE"),
        )
