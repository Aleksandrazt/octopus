"""
Настройки запуска миграций Development
"""

from services.common.db.migrations import run_migrations
from services.development.models.project import Base

# search_path без схемы роли: иначе отражение теряет схему внешнего ключа
run_migrations("development", Base.metadata, configure_logging=True, search_path="public")
