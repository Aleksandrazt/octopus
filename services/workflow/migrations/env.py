"""
Настройки запуска миграций Workflow
"""

from services.common.db.migrations import run_migrations
from services.workflow.models import Base

# Явная схема workflow должна сохраняться при отражении внешних ключей.
run_migrations("workflow", Base.metadata, search_path="public")
