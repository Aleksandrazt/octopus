"""
Движок PostgreSQL сервиса Development
"""

import os

from sqlalchemy import URL

from services.common.db.engine import DatabaseEngine


def database_url() -> URL:
    """
    Собрать URL подключения из переменных окружения Development
    """
    return URL.create(
        drivername="postgresql+psycopg",
        username=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        host=os.environ["DB_HOST"],
        port=int(os.environ["DB_PORT"]),
        database=os.environ["DB_NAME"],
    )


class DevelopmentEngine(DatabaseEngine):
    """
    Асинхронный движок PostgreSQL для сервиса Development
    """

    def __init__(self, url: URL | None = None) -> None:
        """
        Использовать переданный URL или собрать его из окружения Development
        """
        super().__init__(url if url is not None else database_url())
