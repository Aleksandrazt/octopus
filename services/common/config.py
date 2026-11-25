"""
Настройки подключений сервисов
"""

import os
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from sqlalchemy import URL


def database_url() -> "URL":
    """
    Собрать URL подключения из переменных окружения сервиса
    """
    from sqlalchemy import URL

    return URL.create(
        drivername="postgresql+psycopg",
        username=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
    )


def redis_url() -> str:
    """
    Возвращает адрес брокера
    """
    return os.environ.get("REDIS_URL", "redis://redis:6379")


def service_urls(services) -> dict:
    """
    Загружает настроенные адреса сервисов
    """
    return {service: url for service in services if (url := os.environ.get(f"{service.name}_URL"))}
