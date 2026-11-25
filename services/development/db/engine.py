"""
Создание движка Development
"""

from sqlalchemy import URL

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine


def create_development_engine(url: URL | None = None) -> DatabaseEngine:
    """
    Создаёт движок с настройками Development
    """
    return DatabaseEngine(url or database_url())
