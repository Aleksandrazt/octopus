"""
Настройки запуска миграций Diary
"""

from services.common.db.migrations import run_migrations
from services.diary.models.entry import SCHEMA, Base

# Явная схема diary должна сохраняться при отражении внешних ключей.
run_migrations(SCHEMA, Base.metadata, configure_logging=True, search_path="public")
