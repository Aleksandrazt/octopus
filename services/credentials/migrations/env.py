"""
Настройки запуска миграций Credentials
"""

from services.common.db.migrations import run_migrations
from services.credentials.models import env_set  # noqa: F401 — регистрирует таблицу наборов env
from services.credentials.models.secret import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
