"""
Настройки подключений сервисов
"""

import os
from collections.abc import Iterable
from enum import StrEnum


def redis_url() -> str:
    """
    Возвращает адрес брокера
    """
    return os.environ.get("REDIS_URL", "redis://redis:6379")


def service_urls[S: StrEnum](services: Iterable[S]) -> dict[S, str]:
    """
    Загружает настроенные адреса сервисов
    """
    return {service: url for service in services if (url := os.environ.get(f"{service.name}_URL"))}
