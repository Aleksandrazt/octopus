"""
Запросы метрик ачивок дневника
"""

from typing import Final

from sqlalchemy import func, select

from services.common.achievements.queries import (
    MetricQueries,
    count_distinct,
    count_rows,
    longest_streak,
)
from services.diary.achievements import Metric
from services.diary.models.entry import DiaryEntry, DiaryPhoto, DiaryTemplate

VIDEO_TYPES: Final = "video/%"
# Запись засчитывается как активность, если её тип не служебный, например не «Ачивка»:
# иначе записи о полученных ачивках сами открывали бы новые ачивки дневника
IS_ACTIVITY: Final = ~(
    select(DiaryTemplate.id_)
    .where(DiaryTemplate.id_ == DiaryEntry.template_id)
    .where(DiaryTemplate.counts_as_activity.is_(False))
    .exists()
)

METRICS: Final[MetricQueries] = {
    Metric.ENTRIES: count_rows(DiaryEntry, IS_ACTIVITY),
    Metric.LONGEST_STREAK: longest_streak(DiaryEntry.entry_date, IS_ACTIVITY),
    Metric.DAYS_WITH_ENTRIES: count_distinct(DiaryEntry.entry_date, IS_ACTIVITY),
    Metric.MEDIA: count_rows(DiaryPhoto),
    Metric.VIDEOS: count_rows(DiaryPhoto, DiaryPhoto.content_type.like(VIDEO_TYPES)),
    Metric.TAGGED_PHOTOS: count_rows(DiaryPhoto, func.cardinality(DiaryPhoto.tags) > 0),
    Metric.ENTRY_TYPES: count_distinct(DiaryEntry.template_id, IS_ACTIVITY),
}
