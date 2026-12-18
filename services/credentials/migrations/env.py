"""
Настройки запуска миграций Credentials
"""

from services.common.db.migrations import run_migrations
from services.credentials.models import (  # noqa: F401 — регистрируют таблицы
    access_event,
    env_set,
)
from services.credentials.models.secret import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
