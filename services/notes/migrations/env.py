"""
Настройки запуска миграций Notes
"""

from services.common.db.migrations import run_migrations
from services.notes.models.note import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
