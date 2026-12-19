"""
Конфигурация внешних границ Planner
"""

import os
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import CREDENTIALS_URL, credentials_token, optional_url
from services.common.secrets import EnvSecrets
from services.planner.calendar.account import DEFAULT_ACCOUNT_KEY
from services.planner.calendar.caldav import DEFAULT_CALDAV_URL

# Начальная настройка календаря без записи в Credentials
APPLE_ID_VARIABLE: Final = "APPLE_ID"
APPLE_PASSWORD_VARIABLE: Final = "APPLE_APP_PASSWORD"


@dataclass(frozen=True, slots=True)
class PlannerConfig:
    """
    Подключение к Credentials, адрес CalDAV, учётная запись iCloud и адреса источников подсказок

    Без адреса Credentials, без ответа от него или без записи в нём календарь берёт
    учётную запись из APPLE_ID и APPLE_APP_PASSWORD.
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
        credentials_url = optional_url(CREDENTIALS_URL)
        return cls(
            credentials_url=credentials_url,
            credentials_token=credentials_token(credentials_url),
            caldav_url=optional_url("CALDAV_URL") or DEFAULT_CALDAV_URL,
            account_key=os.getenv("APPLE_CREDENTIALS_KEY") or DEFAULT_ACCOUNT_KEY,
            tracker_url=optional_url("TRACKER_URL"),
            publications_url=optional_url("PUBLICATIONS_URL"),
            roadmap_url=optional_url("ROADMAP_URL"),
            notes_url=optional_url("NOTES_URL"),
            care_url=optional_url("CARE_URL"),
        )

    def account_environment(self) -> EnvSecrets:
        """
        Учётная запись iCloud из окружения: пароль приложения и Apple ID как логин записи
        """
        return EnvSecrets(
            {self.account_key: APPLE_PASSWORD_VARIABLE},
            usernames={self.account_key: APPLE_ID_VARIABLE},
        )
