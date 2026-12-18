"""
Конфигурация внешних границ Planner
"""

import os
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import optional_url, secret_setting
from services.planner.calendar.account import DEFAULT_ACCOUNT_KEY
from services.planner.calendar.caldav import DEFAULT_CALDAV_URL
from services.planner.contracts import Account

# Начальная настройка календаря без записи в Credentials
APPLE_ID_VARIABLE: Final = "APPLE_ID"
APPLE_PASSWORD_VARIABLE: Final = "APPLE_APP_PASSWORD"


def fallback_account() -> Account | None:
    """
    Учётная запись iCloud из APPLE_ID и APPLE_APP_PASSWORD, если заданы обе переменные
    """
    user = os.getenv(APPLE_ID_VARIABLE, "").strip()
    password = os.getenv(APPLE_PASSWORD_VARIABLE, "").strip()
    return Account(user, password) if user and password else None


@dataclass(frozen=True, slots=True)
class PlannerConfig:
    """
    Подключение к Credentials, адрес CalDAV, учётная запись iCloud и адреса источников подсказок

    Без адреса Credentials календарь берёт только запасную учётную запись из окружения.
    Без адреса Tracker, Publications, Roadmap, Notes или Care подсказок из этого раздела нет.
    """

    credentials_url: str
    credentials_token: str = field(repr=False)
    caldav_url: str
    account_key: str
    fallback_account: Account | None = field(repr=False)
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
        credentials_url = optional_url("CREDENTIALS_URL")
        return cls(
            credentials_url=credentials_url,
            credentials_token=secret_setting("CREDENTIALS_TOKEN") if credentials_url else "",
            caldav_url=optional_url("CALDAV_URL") or DEFAULT_CALDAV_URL,
            account_key=os.getenv("APPLE_CREDENTIALS_KEY") or DEFAULT_ACCOUNT_KEY,
            fallback_account=fallback_account(),
            tracker_url=optional_url("TRACKER_URL"),
            publications_url=optional_url("PUBLICATIONS_URL"),
            roadmap_url=optional_url("ROADMAP_URL"),
            notes_url=optional_url("NOTES_URL"),
            care_url=optional_url("CARE_URL"),
        )
