"""
Подготовка тестовой базы PostgreSQL для сервисов с миграциями Alembic
"""

from os import environ
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from services.common.db.config import database_url

ROOT = Path(__file__).resolve().parents[1]


def migrate_service(service: str, schema: str) -> None:
    """
    Создать схему сервиса, дважды применить миграции и сверить их с моделями
    """
    if environ.get("CONDUCTOR_TEST_POSTGRES") != "1":
        pytest.skip("Для теста PostgreSQL задай CONDUCTOR_TEST_POSTGRES=1 и DB_*")
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            if not inspect(connection).has_schema(schema):
                connection.execute(text(f"CREATE SCHEMA {schema}"))
        config = Config(str(ROOT / f"services/{service}/alembic.ini"))
        command.upgrade(config, "head")
        command.upgrade(config, "head")
        command.check(config)
    finally:
        engine.dispose()
