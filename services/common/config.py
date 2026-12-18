"""
Настройки подключений сервисов
"""

import os
from collections.abc import Iterable, Mapping
from enum import StrEnum
from pathlib import Path
from typing import Final

FILE_SUFFIX: Final = "_FILE"
# Каталог загруженных файлов в контейнере, если FILES_DIR не задан
DEFAULT_FILES_DIR: Final = "/var/lib/octopus/files"


REDIS_PASSWORD: Final = "REDIS_PASSWORD"


def redis_url() -> str:
    """
    Возвращает адрес брокера
    """
    return os.environ.get("REDIS_URL", "redis://redis:6379")


def redis_password(env: Mapping[str, str] = os.environ) -> str | None:
    """
    Возвращает пароль брокера из REDIS_PASSWORD или REDIS_PASSWORD_FILE

    Пустой пароль означает подключение без аутентификации, как в тестах.
    """
    return secret_setting(REDIS_PASSWORD, env) or None


def secret_setting(name: str, env: Mapping[str, str] = os.environ) -> str:
    """
    Вернуть значение переменной, а если она пуста — содержимое файла из NAME_FILE

    Файлы секретов создаёт контейнер secrets-init при первом запуске стенда.
    Без переменной и файла возвращается пустая строка.
    """
    if value := env.get(name):
        return value
    path = env.get(f"{name}{FILE_SUFFIX}")
    return Path(path).read_text("utf-8").strip() if path else ""


def service_urls[S: StrEnum](services: Iterable[S]) -> dict[S, str]:
    """
    Загружает настроенные адреса сервисов
    """
    return {service: url for service in services if (url := os.environ.get(f"{service.name}_URL"))}


def optional_url(name: str) -> str:
    """
    Адрес из переменной окружения без завершающего «/»; пустая строка выключает связь
    """
    return os.getenv(name, "").strip().rstrip("/")


def positive_int(name: str, default: int) -> int:
    """
    Положительное целое из переменной окружения; пустая переменная даёт значение по умолчанию
    """
    value = int(os.getenv(name) or default)
    if value <= 0:
        raise ValueError(f"{name} должен быть больше нуля")
    return value


def files_dir() -> Path:
    """
    Каталог загруженных файлов сервиса из FILES_DIR
    """
    return Path(os.getenv("FILES_DIR") or DEFAULT_FILES_DIR)
