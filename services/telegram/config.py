"""
Конфигурация внешних границ бота Telegram
"""

import os
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import optional_url, secret_setting
from services.common.timeouts import seconds

DEFAULT_CREDENTIALS_URL: Final = "http://credentials:8000"
DEFAULT_API_URL: Final = "https://api.telegram.org"
DEFAULT_TOKEN_KEY: Final = "telegram.bot_token"
DEFAULT_USERS_KEY: Final = "telegram.allowed_users"
DEFAULT_WATCH_URL_KEY: Final = "telegram.watch_url"
DEFAULT_TIMEZONE: Final = "Europe/Moscow"


@dataclass(frozen=True, slots=True)
class TelegramConfig:
    """
    Подключение к Credentials, Bot API и разделам, которые бот показывает

    Без адреса Planner, Tracker, Notes, Wishlist, Diary, Roadmap, Museum, Care или Publications
    бот не показывает этот раздел.
    """

    credentials_url: str
    credentials_token: str = field(repr=False)
    token_key: str
    users_key: str
    watch_url_key: str
    watch_link_key: str = field(repr=False)
    api_url: str
    planner_url: str
    tracker_url: str
    notes_url: str
    wishlist_url: str
    diary_url: str
    roadmap_url: str
    museum_url: str
    care_url: str
    publications_url: str
    time_zone: str
    poll_seconds: int

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(
            credentials_url=os.getenv("CREDENTIALS_URL", DEFAULT_CREDENTIALS_URL),
            credentials_token=secret_setting("CREDENTIALS_TOKEN"),
            token_key=os.getenv("TELEGRAM_TOKEN_KEY") or DEFAULT_TOKEN_KEY,
            users_key=os.getenv("TELEGRAM_USERS_KEY") or DEFAULT_USERS_KEY,
            watch_url_key=os.getenv("TELEGRAM_WATCH_URL_KEY") or DEFAULT_WATCH_URL_KEY,
            watch_link_key=secret_setting("WATCH_LINK_KEY"),
            api_url=optional_url("TELEGRAM_API_URL") or DEFAULT_API_URL,
            planner_url=optional_url("PLANNER_URL"),
            tracker_url=optional_url("TRACKER_URL"),
            notes_url=optional_url("NOTES_URL"),
            wishlist_url=optional_url("WISHLIST_URL"),
            diary_url=optional_url("DIARY_URL"),
            roadmap_url=optional_url("ROADMAP_URL"),
            museum_url=optional_url("MUSEUM_URL"),
            care_url=optional_url("CARE_URL"),
            publications_url=optional_url("PUBLICATIONS_URL"),
            time_zone=os.getenv("TELEGRAM_TIMEZONE") or DEFAULT_TIMEZONE,
            poll_seconds=seconds("TELEGRAM_POLL_SECONDS", 25),
        )
