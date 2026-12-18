"""
Настройки запуска миграций Care
"""

from services.care.models.care import SCHEMA, Base
from services.common.db.migrations import run_migrations

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
