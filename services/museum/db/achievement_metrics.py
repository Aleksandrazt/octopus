"""
Запросы метрик ачивок музея
"""

from typing import Final

from services.common.achievements.queries import MetricQueries, count_distinct, count_rows
from services.museum.achievements import Metric
from services.museum.models.work import Hall, Work

METRICS: Final[MetricQueries] = {
    Metric.WORKS: count_rows(Work),
    Metric.HALLS: count_rows(Hall),
    Metric.CENTURIES: count_distinct(Work.century),
    Metric.AUTHORS: count_distinct(Work.author),
    Metric.KINDS: count_distinct(Work.kind),
    Metric.PLACES: count_distinct(Work.seen_at),
}
