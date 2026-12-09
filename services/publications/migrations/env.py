"""
Настройки запуска миграций Publications
"""

from services.common.db.migrations import run_migrations
from services.publications.models.publication import SCHEMA, Base

# Явная схема publications должна сохраняться при отражении внешних ключей.
run_migrations(SCHEMA, Base.metadata, configure_logging=True, search_path="public")
