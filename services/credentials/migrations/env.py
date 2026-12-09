"""
Настройки запуска миграций Credentials
"""

from services.common.db.migrations import run_migrations
from services.credentials.models.secret import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
