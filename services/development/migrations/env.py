"""
Настройки запуска миграций Development
"""

from services.common.db.migrations import run_migrations
from services.development.models.project import Base

run_migrations("development", Base.metadata, configure_logging=True)
