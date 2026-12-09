"""
Настройки запуска миграций Wishlist
"""

from services.common.db.migrations import run_migrations
from services.wishlist.models.item import SCHEMA, Base

run_migrations(SCHEMA, Base.metadata, configure_logging=True)
