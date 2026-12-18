"""
Конфигурация внешних границ бота Telegram и сервиса просмотра
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import optional_url, secret_setting
from services.common.timeouts import seconds
from services.telegram.access import FALLBACK_VARIABLES
from services.telegram.sections import SectionKey

DEFAULT_CREDENTIALS_URL: Final = "http://credentials:8000"
DEFAULT_API_URL: Final = "https://api.telegram.org"
DEFAULT_TOKEN_KEY: Final = "telegram.bot_token"
DEFAULT_USERS_KEY: Final = "telegram.allowed_users"
DEFAULT_WATCH_URL_KEY: Final = "telegram.watch_url"
DEFAULT_TIMEZONE: Final = "Europe/Moscow"
WATCH_LINK_KEY_SETTING: Final = "WATCH_LINK_KEY"
TRACKER_URL_VARIABLE: Final = "TRACKER_URL"


def time_zone_from_env() -> str:
    """
    Часовой пояс пользователя бота
    """
    return os.getenv("TELEGRAM_TIMEZONE") or DEFAULT_TIMEZONE


@dataclass(frozen=True, slots=True)
class TelegramConfig:
    """
    Подключение к Credentials, Bot API и разделам, которые бот показывает

    Раздел без адреса в section_urls бот не показывает.
    """

    credentials_url: str
    credentials_token: str = field(repr=False)
    token_key: str
    users_key: str
    watch_url_key: str
    watch_link_key: str = field(repr=False)
    api_url: str
    # Адреса разделов по ключу; пустой адрес — раздел не подключён
    section_urls: Mapping[SectionKey, str]
    # Токен, пользователи и адрес просмотра из окружения на случай, если Credentials пуст
    bot_fallback: Mapping[str, str] = field(repr=False)
    time_zone: str
    poll_seconds: int

    @classmethod
    def from_env(cls, section_variables: Mapping[SectionKey, str]) -> Self:
        """
        Загрузить настройки при старте приложения; адрес раздела берётся из его переменной
        """
        return cls(
            credentials_url=os.getenv("CREDENTIALS_URL", DEFAULT_CREDENTIALS_URL),
            credentials_token=secret_setting("CREDENTIALS_TOKEN"),
            token_key=os.getenv("TELEGRAM_TOKEN_KEY") or DEFAULT_TOKEN_KEY,
            users_key=os.getenv("TELEGRAM_USERS_KEY") or DEFAULT_USERS_KEY,
            watch_url_key=os.getenv("TELEGRAM_WATCH_URL_KEY") or DEFAULT_WATCH_URL_KEY,
            watch_link_key=secret_setting(WATCH_LINK_KEY_SETTING),
            api_url=optional_url("TELEGRAM_API_URL") or DEFAULT_API_URL,
            section_urls={
                key: optional_url(variable) for key, variable in section_variables.items()
            },
            bot_fallback={name: value for name in FALLBACK_VARIABLES if (value := os.getenv(name))},
            time_zone=time_zone_from_env(),
            poll_seconds=seconds("TELEGRAM_POLL_SECONDS", 25),
        )


@dataclass(frozen=True, slots=True)
class WatchConfig:
    """
    Сервис просмотра: ключ подписи ссылок, адрес трекера и часовой пояс
    """

    link_key: str = field(repr=False)
    tracker_url: str
    time_zone: str

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте контейнера
        """
        return cls(
            link_key=secret_setting(WATCH_LINK_KEY_SETTING),
            tracker_url=optional_url(TRACKER_URL_VARIABLE),
            time_zone=time_zone_from_env(),
        )
