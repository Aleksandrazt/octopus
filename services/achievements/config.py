"""
Настройки сервиса ачивок
"""

import os
from dataclasses import dataclass
from typing import Final, Self
from zoneinfo import ZoneInfo

from services.common.config import optional_url, positive_int, service_urls
from services.common.constant.enums import Service

# Разделы, которые объявляют свои ачивки; адрес каждого — <СЕРВИС>_URL, пустой выключает раздел
SOURCES: Final = (
    Service.DIARY,
    Service.TRACKER,
    Service.NOTES,
    Service.PUBLICATIONS,
    Service.PLANNER,
    Service.MUSEUM,
    Service.CARE,
    Service.WISHLIST,
    Service.ROADMAP,
)
DEFAULT_SYNC_SECONDS: Final = 300
DEFAULT_TIMEZONE: Final = "Europe/Moscow"


@dataclass(frozen=True, slots=True)
class AchievementsConfig:
    """
    Адреса разделов и дневника, период опроса и часовой пояс даты получения ачивки
    """

    sources: dict[Service, str]
    diary_url: str
    sync_seconds: int
    time_zone: ZoneInfo

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(
            service_urls(SOURCES),
            optional_url("DIARY_URL"),
            positive_int("ACHIEVEMENTS_SYNC_SECONDS", DEFAULT_SYNC_SECONDS),
            ZoneInfo(os.getenv("ACHIEVEMENTS_TIMEZONE") or DEFAULT_TIMEZONE),
        )
