"""
Настройки запуска миграций Roadmap
"""

from services.common.db.migrations import run_migrations
from services.roadmap.models.plan import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
