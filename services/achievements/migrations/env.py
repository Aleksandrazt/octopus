"""
Настройки запуска миграций Achievements
"""

from services.achievements.models.achievement import SCHEMA, Base
from services.common.db.migrations import run_migrations

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
