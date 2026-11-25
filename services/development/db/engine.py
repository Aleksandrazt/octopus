"""
Создание движка Development
"""

from sqlalchemy import URL

from services.common.config import database_url as database_url
from services.common.db.engine import DatabaseEngine


def DevelopmentEngine(url: URL | None = None) -> DatabaseEngine:
    """
    Создаёт движок с настройками Development
    """
    return DatabaseEngine(url or database_url())
