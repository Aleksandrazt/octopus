"""
Ачивки плана дня
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement

# Сколько дел должно быть в дне, чтобы выполненный целиком день считался идеальным
PERFECT_DAY_ITEMS: Final = 5


class Metric(StrEnum):
    """
    Метрики плана дня, по которым открываются ачивки
    """

    ITEMS = "items"
    DONE = "done"
    ROUTINES = "routines"
    PERFECT_DAYS = "perfect_days"
    DONE_STREAK = "done_streak"


ACHIEVEMENTS: Final = (
    Achievement("first_plan", "План есть", "Запланировано первое дело", "🗒️", Metric.ITEMS),
    Achievement("productive", "Продуктивность", "Выполнено сто дел", "⚡", Metric.DONE, 100),
    Achievement("routine", "Режим", "Заведено три регулярных дела", "🔁", Metric.ROUTINES, 3),
    Achievement(
        "perfect_day",
        "Идеальный день",
        f"Выполнены все дела дня, а их не меньше {PERFECT_DAY_ITEMS}",
        "🌞",
        Metric.PERFECT_DAYS,
    ),
    Achievement(
        "perfect_ten",
        "Десять из десяти",
        "Десять идеальных дней",
        "💯",
        Metric.PERFECT_DAYS,
        10,
    ),
    Achievement(
        "momentum",
        "Набрала ход",
        "Хотя бы одно дело выполнено семь дней подряд",
        "🚀",
        Metric.DONE_STREAK,
        7,
    ),
)
