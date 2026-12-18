"""
Настройки запуска миграций Museum
"""

from services.common.db.migrations import run_migrations
from services.museum.models.work import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
