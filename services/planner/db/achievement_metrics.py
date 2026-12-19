"""
Запросы метрик ачивок плана дня
"""

from typing import Final

from sqlalchemy import func, select

from services.common.achievements.queries import (
    MetricQueries,
    MetricQuery,
    count_rows,
    longest_streak,
)
from services.planner.achievements import PERFECT_DAY_ITEMS, Metric
from services.planner.models.plan import PlanItem, Routine


def _perfect_days() -> MetricQuery:
    """
    Число дней, где дел не меньше PERFECT_DAY_ITEMS и все они выполнены
    """
    days = (
        select(PlanItem.day)
        .group_by(PlanItem.day)
        .having(func.count() >= PERFECT_DAY_ITEMS, func.bool_and(PlanItem.done))
        .subquery()
    )
    return select(func.count()).select_from(days)


METRICS: Final[MetricQueries] = {
    Metric.ITEMS: count_rows(PlanItem),
    Metric.DONE: count_rows(PlanItem, PlanItem.done),
    Metric.ROUTINES: count_rows(Routine),
    Metric.PERFECT_DAYS: _perfect_days(),
    Metric.DONE_STREAK: longest_streak(PlanItem.day, PlanItem.done),
}
