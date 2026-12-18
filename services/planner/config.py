"""
Конфигурация внешних границ Planner
"""

import os
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import optional_url, secret_setting
from services.planner.calendar.account import DEFAULT_ACCOUNT_KEY
from services.planner.calendar.caldav import DEFAULT_CALDAV_URL

DEFAULT_CREDENTIALS_URL: Final = "http://credentials:8000"


@dataclass(frozen=True, slots=True)
class PlannerConfig:
    """
    Подключение к Credentials, адрес CalDAV, ключ записи iCloud и адреса источников подсказок

    Без адреса Tracker, Publications, Roadmap, Notes или Care подсказок из этого раздела нет.
    """

    credentials_url: str
    credentials_token: str = field(repr=False)
    caldav_url: str
    account_key: str
    tracker_url: str
    publications_url: str
    roadmap_url: str
    notes_url: str
    care_url: str = ""

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(
            credentials_url=os.getenv("CREDENTIALS_URL", DEFAULT_CREDENTIALS_URL),
            credentials_token=secret_setting("CREDENTIALS_TOKEN"),
            caldav_url=optional_url("CALDAV_URL") or DEFAULT_CALDAV_URL,
            account_key=os.getenv("APPLE_CREDENTIALS_KEY") or DEFAULT_ACCOUNT_KEY,
            tracker_url=optional_url("TRACKER_URL"),
            publications_url=optional_url("PUBLICATIONS_URL"),
            roadmap_url=optional_url("ROADMAP_URL"),
            notes_url=optional_url("NOTES_URL"),
            care_url=optional_url("CARE_URL"),
        )
