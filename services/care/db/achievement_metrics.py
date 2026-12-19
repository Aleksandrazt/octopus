"""
Запросы метрик ачивок ухода
"""

from typing import Final

from services.care.achievements import Metric
from services.care.models.care import Intake, Recipe, SkinProduct, SkinStep
from services.common.achievements.queries import (
    MetricQueries,
    count_distinct,
    count_rows,
    longest_streak,
)

METRICS: Final[MetricQueries] = {
    Metric.SKIN_DAYS: count_distinct(SkinStep.weekday),
    Metric.INTAKES: count_rows(Intake),
    Metric.INTAKE_STREAK: longest_streak(Intake.day),
    Metric.RECIPES: count_rows(Recipe),
    Metric.PRODUCTS: count_rows(SkinProduct),
}
