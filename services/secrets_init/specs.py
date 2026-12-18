"""
Какие секреты нужны стенду и как их создать
"""

import secrets
from base64 import urlsafe_b64encode
from collections.abc import Callable
from dataclasses import dataclass
from typing import Final

DATABASE_SERVICES: Final = (
    "care",
    "credentials",
    "development",
    "diary",
    "museum",
    "notes",
    "planner",
    "publications",
    "roadmap",
    "tracker",
    "wishlist",
    "workflow",
)
# Execution Worker получает из Credentials только наборы env проектов,
# см. access_policy
CREDENTIALS_CONSUMERS: Final = ("development", "execution-worker", "planner", "telegram")
PASSWORD_BYTES: Final = 24
MASTER_KEY_BYTES: Final = 32
FIRST_KEY_ID: Final = "k1"
DB_PASSWORD_SUFFIX: Final = "_db_password"
SERVICE_TOKENS_FILE: Final = "credentials_service_tokens"
CREDENTIALS_KEYS_FILE: Final = "credentials_keys"
# Ключ подписи ссылок на просмотр: бот подписывает, сервис просмотра проверяет
WATCH_LINK_KEY_FILE: Final = "watch_link_key"
WATCH_LINK_SERVICES: Final = ("telegram", "telegram-watch")
CREDENTIALS_SERVICE: Final = "credentials"


def random_token() -> str:
    """
    Случайная строка для пароля или токена без символов, требующих экранирования
    """
    return secrets.token_urlsafe(PASSWORD_BYTES)


def master_key() -> str:
    """
    Мастер-ключ AES-256 в формате CREDENTIALS_KEYS: id:base64url
    """
    return f"{FIRST_KEY_ID}:{urlsafe_b64encode(secrets.token_bytes(MASTER_KEY_BYTES)).decode()}"


@dataclass(frozen=True, slots=True)
class SecretSpec:
    """
    Файл секрета, переменная с начальным значением и способ создать значение

    Значение из переменной окружения берётся только при создании файла, поэтому уже
    созданный секрет не меняется и совпадает с ролями в базе.
    """

    file: str
    seed_variable: str
    generate: Callable[[], str] = random_token


def consumer_token_file(service: str) -> str:
    """
    Имя файла с токеном, по которому сервис читает значения из Credentials
    """
    return f"{service}_credentials_token"


def consumer_token_variable(service: str) -> str:
    """
    Переменная с начальным значением токена сервиса: дефис в имени сервиса меняется на «_»
    """
    return f"{service.replace('-', '_').upper()}_CREDENTIALS_TOKEN"


def secret_specs() -> list[SecretSpec]:
    """
    Все секреты, которые создаёт secrets-init
    """
    return [
        SecretSpec("postgres_password", "POSTGRES_PASSWORD"),
        *(
            SecretSpec(f"{service}{DB_PASSWORD_SUFFIX}", f"{service.upper()}_DB_PASSWORD")
            for service in DATABASE_SERVICES
        ),
        SecretSpec(CREDENTIALS_KEYS_FILE, "CREDENTIALS_KEYS", master_key),
        *(
            SecretSpec(consumer_token_file(service), consumer_token_variable(service))
            for service in CREDENTIALS_CONSUMERS
        ),
        SecretSpec(WATCH_LINK_KEY_FILE, "WATCH_LINK_KEY"),
    ]


def service_files() -> dict[str, tuple[str, ...]]:
    """
    Какие файлы секретов получает каждый сервис в свой том

    Сервис видит только пароль своей роли и собственные токены. Мастер-ключ и
    список токенов есть только у Credentials, пароль администратора — ни у кого.
    """
    files = {service: (f"{service}{DB_PASSWORD_SUFFIX}",) for service in DATABASE_SERVICES}
    files[CREDENTIALS_SERVICE] += (CREDENTIALS_KEYS_FILE, SERVICE_TOKENS_FILE)
    for service in CREDENTIALS_CONSUMERS:
        files[service] = (*files.get(service, ()), consumer_token_file(service))
    for service in WATCH_LINK_SERVICES:
        files[service] = (*files.get(service, ()), WATCH_LINK_KEY_FILE)
    return files
