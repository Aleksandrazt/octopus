"""
Настройки подключения PostgreSQL
"""

import os

from sqlalchemy import URL


def database_url() -> URL:
    """
    Собрать URL подключения из переменных окружения сервиса
    """

    return URL.create(
        drivername="postgresql+psycopg",
        username=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
    )
