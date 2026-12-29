"""
Разделы бота; импорт модуля раздела регистрирует его в PLUGINS
"""

from services.telegram.plugins import (
    care,
    diary,
    moodboards,
    museum,
    notes,
    planner,
    publications,
    roadmap,
    tracker,
    wishlist,
    workout,
)
from services.telegram.plugins.base import PLUGINS

__all__ = [
    "PLUGINS",
    "care",
    "diary",
    "moodboards",
    "museum",
    "notes",
    "planner",
    "publications",
    "roadmap",
    "tracker",
    "wishlist",
    "workout",
]
