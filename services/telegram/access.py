"""
Настройки бота из Credentials и правило, кому бот отвечает
"""

import re
from collections.abc import Mapping
from types import MappingProxyType
from typing import Final, Protocol

from services.telegram.contracts import BotSettings, Incoming

# Начальная настройка без Credentials
TOKEN_VARIABLE: Final = "TELEGRAM_BOT_TOKEN"
USERS_VARIABLE: Final = "TELEGRAM_ALLOWED_USERS"
WATCH_URL_VARIABLE: Final = "TELEGRAM_WATCH_URL"
WATCH_URL_SCHEMES: Final = ("http://", "https://")
USER_ID_SEPARATORS: Final = re.compile(r"[\s,;]+")
# Переменные окружения, которые подменяют пустые записи Credentials
FALLBACK_VARIABLES: Final = (TOKEN_VARIABLE, USERS_VARIABLE, WATCH_URL_VARIABLE)
NO_FALLBACK: Final[Mapping[str, str]] = MappingProxyType({})


class SecretValues(Protocol):
    """
    Источник значений Credentials по машинному ключу
    """

    async def get(self, key: str) -> str | None:
        """
        Значение или None, если записи нет
        """
        ...


def parse_user_ids(value: str) -> frozenset[int]:
    """
    Числовые id пользователей Telegram через запятую, пробел или с новой строки

    Всё, что не похоже на id пользователя (имя, отрицательный id группы), отбрасывается:
    бот не должен отвечать никому, кроме явно перечисленных людей.
    """
    parts = (part for part in USER_ID_SEPARATORS.split(value.strip()) if part)
    return frozenset(int(part) for part in parts if part.isdecimal() and int(part) > 0)


class CredentialsBotSettings:
    """
    Токен и допущенные пользователи из Credentials, иначе из значений окружения

    Значения читаются при каждом обращении: замена токена или списка пользователей
    подхватывается без перезапуска сервиса.
    """

    def __init__(
        self,
        secrets: SecretValues,
        token_key: str,
        users_key: str,
        watch_url_key: str = "",
        env: Mapping[str, str] = NO_FALLBACK,
    ) -> None:
        """
        Запомнить источник значений, машинные ключи записей и запасные значения окружения,
        прочитанные при сборке приложения
        """
        self._secrets = secrets
        self._token_key = token_key
        self._users_key = users_key
        self._watch_url_key = watch_url_key
        self._env = env

    async def load(self) -> BotSettings | None:
        """
        Настройки бота; без токена или без единого допущенного пользователя бота нет
        """
        token = await self._value(self._token_key, TOKEN_VARIABLE)
        users = parse_user_ids(await self._value(self._users_key, USERS_VARIABLE))
        if not (token and users):
            return None
        return BotSettings(token, users, await self._watch_url())

    async def _watch_url(self) -> str:
        """
        Адрес сервиса просмотра; не http(s) — как будто его нет
        """
        if not self._watch_url_key:
            return ""
        url = (await self._value(self._watch_url_key, WATCH_URL_VARIABLE)).rstrip("/")
        return url if url.startswith(WATCH_URL_SCHEMES) else ""

    async def _value(self, key: str, variable: str) -> str:
        """
        Значение записи Credentials или переменной окружения
        """
        value = await self._secrets.get(key)
        return (value if value is not None else self._env.get(variable, "")).strip()


def allows(settings: BotSettings, incoming: Incoming) -> bool:
    """
    Отвечать только допущенному пользователю и только в его личном чате с ботом

    В группе или канале бот молчит даже для допущенного пользователя: там сообщения
    видят другие люди.
    """
    return (
        incoming.private
        and incoming.user_id is not None
        and incoming.user_id in settings.allowed_users
        and incoming.chat_id == incoming.user_id
    )
