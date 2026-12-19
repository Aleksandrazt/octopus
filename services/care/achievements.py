"""
Ачивки здоровья и ухода
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement

WEEK_DAYS: Final = 7


class Metric(StrEnum):
    """
    Метрики ухода, по которым открываются ачивки
    """

    SKIN_DAYS = "skin_days"
    INTAKES = "intakes"
    INTAKE_STREAK = "intake_streak"
    RECIPES = "recipes"
    PRODUCTS = "products"


ACHIEVEMENTS: Final = (
    Achievement(
        "ritual",
        "Ритуал",
        "Уход за кожей расписан на все дни недели",
        "🧴",
        Metric.SKIN_DAYS,
        WEEK_DAYS,
    ),
    Achievement(
        "not_forgotten", "Не забыла!", "Тридцать отметок о приёме", "💊", Metric.INTAKES, 30
    ),
    Achievement(
        "iron_will",
        "Железная дисциплина",
        "Двести отметок о приёме",
        "🛡️",
        Metric.INTAKES,
        200,
    ),
    Achievement(
        "course_done",
        "Курс пройден",
        "Отметки о приёме четырнадцать дней подряд",
        "📅",
        Metric.INTAKE_STREAK,
        14,
    ),
    Achievement("chef", "Шеф", "В книге десять рецептов", "👩‍🍳", Metric.RECIPES, 10),
    Achievement(
        "beauty_shelf", "Полочка красоты", "Записано пять средств ухода", "✨", Metric.PRODUCTS, 5
    ),
)
