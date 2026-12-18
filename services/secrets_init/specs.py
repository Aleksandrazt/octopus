"""
Какие секреты нужны стенду и как их создать
"""

import secrets
from base64 import urlsafe_b64encode
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Final

from services.common.db.admin import password_file

# Сервисы и хранилища стенда без своей схемы в базе; каждый другой смонтированный сервис
# получает роль
SERVICES_WITHOUT_DATABASE: Final = frozenset(
    {
        "execution-worker",
        "gateway",
        "postgres",
        "redis",
        "task-manager",
        "telegram",
        "telegram-watch",
    }
)
# Execution Worker получает из Credentials только наборы env проектов, Gateway — только
# пользовательские маршруты, см. access_policy
CREDENTIALS_CONSUMERS: Final = (
    "development",
    "execution-worker",
    "gateway",
    "planner",
    "telegram",
)
PASSWORD_BYTES: Final = 24
MASTER_KEY_BYTES: Final = 32
FIRST_KEY_ID: Final = "k1"
SERVICE_TOKENS_FILE: Final = "credentials_service_tokens"
CREDENTIALS_KEYS_FILE: Final = "credentials_keys"
# Ключ подписи ссылок на просмотр: бот подписывает, сервис просмотра проверяет
WATCH_LINK_KEY_FILE: Final = "watch_link_key"
WATCH_LINK_SERVICES: Final = ("telegram", "telegram-watch")
CREDENTIALS_SERVICE: Final = "credentials"
ADMIN_PASSWORD_FILE: Final = "postgres_password"
# Тома, куда exporter без прав root дописывает ключи Credentials из архива: кроме общего
# тома secrets, это копия в томе Credentials
EXPORTER_WRITABLE_SERVICES: Final = (CREDENTIALS_SERVICE,)
# Пароль Redis: сам брокер и его клиенты
REDIS_PASSWORD_FILE: Final = "redis_password"
REDIS_SERVICES: Final = ("redis", "task-manager", "workflow")
# Токен, по которому Execution Worker принимает задачи только от Task Manager
WORKER_TOKEN_FILE: Final = "worker_token"
WORKER_TOKEN_SERVICES: Final = ("execution-worker", "task-manager")
# Общие секреты нескольких сервисов: файл → сервисы, которые получают его в свой том.
# Пароль администратора базы получает только сам PostgreSQL
SHARED_FILES: Final = {
    ADMIN_PASSWORD_FILE: ("postgres",),
    REDIS_PASSWORD_FILE: REDIS_SERVICES,
    WATCH_LINK_KEY_FILE: WATCH_LINK_SERVICES,
    WORKER_TOKEN_FILE: WORKER_TOKEN_SERVICES,
}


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
    Переменная с начальным значением токена сервиса
    """
    return _variable(service, "CREDENTIALS_TOKEN")


def _variable(service: str, suffix: str) -> str:
    """
    Имя переменной окружения сервиса: дефис в имени сервиса меняется на «_»
    """
    return f"{service.replace('-', '_').upper()}_{suffix}"


def database_services(services: Iterable[str]) -> list[str]:
    """
    Сервисы стенда, которым нужны роль и схема в базе, по алфавиту
    """
    return sorted(service for service in services if service not in SERVICES_WITHOUT_DATABASE)


def secret_specs(services: Iterable[str]) -> list[SecretSpec]:
    """
    Все секреты, которые secrets-init создаёт для сервисов стенда
    """
    return [
        SecretSpec(ADMIN_PASSWORD_FILE, "POSTGRES_PASSWORD"),
        *(
            SecretSpec(password_file(service), _variable(service, "DB_PASSWORD"))
            for service in database_services(services)
        ),
        SecretSpec(CREDENTIALS_KEYS_FILE, "CREDENTIALS_KEYS", master_key),
        *(
            SecretSpec(consumer_token_file(service), consumer_token_variable(service))
            for service in CREDENTIALS_CONSUMERS
        ),
        SecretSpec(WATCH_LINK_KEY_FILE, "WATCH_LINK_KEY"),
        SecretSpec(REDIS_PASSWORD_FILE, "REDIS_PASSWORD"),
        SecretSpec(WORKER_TOKEN_FILE, "WORKER_TOKEN"),
    ]


def service_files(services: Iterable[str]) -> dict[str, tuple[str, ...]]:
    """
    Какие файлы секретов получает каждый сервис стенда в свой том

    Сервис видит только пароль своей роли и собственные токены. Мастер-ключ и
    список токенов есть только у Credentials, пароль администратора — только у PostgreSQL.
    """
    installed = list(services)
    databases = set(database_services(installed))
    return {service: _own_files(service, service in databases) for service in installed}


def _own_files(service: str, has_database: bool) -> tuple[str, ...]:
    """
    Файлы секретов одного сервиса
    """
    files = [password_file(service)] if has_database else []
    files += [CREDENTIALS_KEYS_FILE, SERVICE_TOKENS_FILE] if service == CREDENTIALS_SERVICE else []
    files += [consumer_token_file(service)] if service in CREDENTIALS_CONSUMERS else []
    files += [file for file, owners in SHARED_FILES.items() if service in owners]
    return tuple(files)
