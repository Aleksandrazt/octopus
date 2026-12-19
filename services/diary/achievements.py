"""
Ачивки дневника
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики дневника, по которым открываются ачивки
    """

    ENTRIES = "entries"
    LONGEST_STREAK = "longest_streak"
    MEDIA = "media"
    VIDEOS = "videos"
    TAGGED_PHOTOS = "tagged_photos"
    ENTRY_TYPES = "entry_types"
    DAYS_WITH_ENTRIES = "days_with_entries"


ACHIEVEMENTS: Final = (
    Achievement(
        "first_entry", "Дорогой дневник", "Сделана первая запись в дневнике", "📖", Metric.ENTRIES
    ),
    Achievement("chronicler", "Летописец", "В дневнике сотня записей", "🪶", Metric.ENTRIES, 100),
    Achievement(
        "honest_week",
        "Неделя честности",
        "Записи семь дней подряд",
        "🗓️",
        Metric.LONGEST_STREAK,
        7,
    ),
    Achievement(
        "habit",
        "Привычка, а не порыв",
        "Записи тридцать дней подряд",
        "🔥",
        Metric.LONGEST_STREAK,
        30,
    ),
    Achievement(
        "year_in_pages",
        "Год в страницах",
        "Записи есть в 365 разных днях",
        "🌍",
        Metric.DAYS_WITH_ENTRIES,
        365,
    ),
    Achievement(
        "photo_chronicle", "Фотохроника", "В дневнике сотня фото и видео", "📸", Metric.MEDIA, 100
    ),
    Achievement(
        "everyday_director",
        "Режиссёр будней",
        "В дневнике десять видео",
        "🎬",
        Metric.VIDEOS,
        10,
    ),
    Achievement(
        "neat_archive",
        "Всё по полочкам",
        "Полсотни фото с тегами",
        "🏷️",
        Metric.TAGGED_PHOTOS,
        50,
    ),
    Achievement(
        "many_sides",
        "Многогранность",
        "Записи трёх разных типов",
        "🎭",
        Metric.ENTRY_TYPES,
        3,
    ),
)
