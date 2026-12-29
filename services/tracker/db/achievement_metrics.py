"""
Запросы метрик ачивок трекера
"""

from typing import Final

from services.common.achievements.queries import (
    MetricQueries,
    MetricQuery,
    count_distinct,
    count_rows,
)
from services.tracker.achievements import Metric
from services.tracker.enums import TitleKind, TrackStatus
from services.tracker.models.item import TrackedItem, TrackedQuote

COMPLETED: Final = TrackedItem.status == TrackStatus.COMPLETED


def _completed(*kinds: TitleKind) -> MetricQuery:
    """
    Число завершённых позиций указанных видов
    """
    return count_rows(TrackedItem, COMPLETED, TrackedItem.kind.in_(kinds))


METRICS: Final[MetricQueries] = {
    Metric.COMPLETED: count_rows(TrackedItem, COMPLETED),
    Metric.BOOKS: _completed(TitleKind.BOOK, TitleKind.AUDIOBOOK),
    Metric.MOVIES: _completed(TitleKind.MOVIE),
    Metric.SERIES: _completed(TitleKind.SERIES),
    Metric.GAMES: _completed(TitleKind.GAME),
    Metric.COMPLETED_KINDS: count_distinct(TrackedItem.kind, COMPLETED),
    Metric.RATED: count_rows(TrackedItem, TrackedItem.rating.is_not(None)),
    Metric.QUOTES: count_rows(TrackedQuote),
    Metric.DROPPED: count_rows(TrackedItem, TrackedItem.status == TrackStatus.DROPPED),
    Metric.RECOMMENDED: count_rows(TrackedItem, COMPLETED, TrackedItem.recommended_by.is_not(None)),
}
