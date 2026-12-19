"""
Запросы метрик ачивок покупок
"""

from typing import Final

from services.common.achievements.queries import MetricQueries, count_distinct, count_rows
from services.wishlist.achievements import Metric
from services.wishlist.enums import WishStatus
from services.wishlist.models.item import WishlistItem

METRICS: Final[MetricQueries] = {
    Metric.WISHES: count_rows(WishlistItem),
    Metric.PURCHASED: count_rows(WishlistItem, WishlistItem.status == WishStatus.PURCHASED),
    Metric.CANCELLED: count_rows(WishlistItem, WishlistItem.status == WishStatus.CANCELLED),
    Metric.CATEGORIES: count_distinct(WishlistItem.category),
}
