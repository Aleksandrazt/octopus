"""
Настройки запуска миграций Planner
"""

from services.common.db.migrations import run_migrations
from services.planner.models.plan import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
