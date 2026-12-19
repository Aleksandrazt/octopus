"""
Настройки защиты Gateway: допустимые имена хоста, документация API, размер тела и токен
Credentials
"""

import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import (
    CREDENTIALS_URL,
    credentials_token,
    optional_url,
    positive_int,
)
from services.gateway.service_name import Service

# Имена, под которыми Gateway открывают браузер (localhost, 127.0.0.1) и сервисы стенда
DEFAULT_ALLOWED_HOSTS: Final = ("localhost", "127.0.0.1", "gateway")
ALLOWED_HOSTS_ENV: Final = "GATEWAY_ALLOWED_HOSTS"
DOCS_ENV: Final = "GATEWAY_DOCS"
MAX_BODY_ENV: Final = "GATEWAY_MAX_BODY_BYTES"
MISSING_CREDENTIALS_TOKEN: Final = (
    "Адрес Credentials задан, а токена Gateway нет: запросы в Credentials уйдут без него"
)
ENABLED_VALUES: Final = frozenset({"1", "true", "yes", "on"})
# Обычные запросы API небольшие: столько же пропускает nginx интерфейса
DEFAULT_MAX_BODY_BYTES: Final = 25 * 1024 * 1024
DOCS_PATHS: Final = ("docs_url", "redoc_url", "openapi_url")


def host_list(value: str) -> tuple[str, ...]:
    """
    Имена хостов из строки через запятую; пустая строка даёт имена по умолчанию
    """
    hosts = tuple(host.strip().lower() for host in value.split(",") if host.strip())
    return hosts or DEFAULT_ALLOWED_HOSTS


def flag(value: str) -> bool:
    """
    Включён ли флаг из переменной окружения
    """
    return value.strip().lower() in ENABLED_VALUES


logger = logging.getLogger(__name__)


def gateway_credentials_token() -> str:
    """
    Токен Gateway для Credentials; без блока Credentials или файла токена — пустая строка

    Gateway стартует и без токена, но, если адрес Credentials задан, предупреждает в журнале:
    иначе ответы 401 от Credentials остались бы без объяснения.
    """
    url = optional_url(CREDENTIALS_URL)
    token = credentials_token(url)
    if url and not token:
        logger.warning(MISSING_CREDENTIALS_TOKEN)
    return token


def bearer_headers(token: str) -> dict[str, str]:
    """
    Заголовок Authorization с токеном; пустой токен не добавляет заголовок
    """
    return {"Authorization": f"Bearer {token}"} if token else {}


@dataclass(frozen=True, slots=True)
class GatewaySettings:
    """
    Настройки защиты Gateway

    service_headers — заголовки, которые Gateway добавляет к каждому запросу в сервис,
    например токен Credentials.
    """

    allowed_hosts: tuple[str, ...] = DEFAULT_ALLOWED_HOSTS
    docs: bool = False
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES
    service_headers: Mapping[Service, Mapping[str, str]] = field(default_factory=dict)

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки из переменных окружения
        """
        return cls(
            allowed_hosts=host_list(os.getenv(ALLOWED_HOSTS_ENV, "")),
            docs=flag(os.getenv(DOCS_ENV, "")),
            max_body_bytes=positive_int(MAX_BODY_ENV, DEFAULT_MAX_BODY_BYTES),
            service_headers={Service.CREDENTIALS: bearer_headers(gateway_credentials_token())},
        )

    def docs_urls(self) -> dict[str, str | None]:
        """
        Параметры FastAPI для документации API: без флага GATEWAY_DOCS она выключена
        """
        return {} if self.docs else dict.fromkeys(DOCS_PATHS)
