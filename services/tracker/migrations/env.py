"""
Настройки запуска миграций Tracker
"""

from services.common.db.migrations import run_migrations
from services.tracker.models.item import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
