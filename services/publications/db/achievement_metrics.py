"""
Запросы метрик ачивок публикаций
"""

from typing import Final

from services.common.achievements.queries import MetricQueries, count_rows
from services.publications.achievements import Metric
from services.publications.enums import PublicationKind, PublicationStatus
from services.publications.models.publication import Illustration, Publication, Quote

METRICS: Final[MetricQueries] = {
    Metric.DRAFTS: count_rows(Publication),
    Metric.PUBLISHED: count_rows(Publication, Publication.status == PublicationStatus.PUBLISHED),
    Metric.FICTION: count_rows(Publication, Publication.kind == PublicationKind.FICTION),
    Metric.ILLUSTRATIONS: count_rows(Illustration),
    Metric.QUOTES: count_rows(Quote),
}
