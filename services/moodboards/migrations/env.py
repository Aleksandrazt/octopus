"""
Настройки запуска миграций Moodboards
"""

from services.common.db.migrations import run_migrations
from services.moodboards.models.board import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
