"""
Ачивки списка покупок
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики покупок, по которым открываются ачивки
    """

    WISHES = "wishes"
    PURCHASED = "purchased"
    CANCELLED = "cancelled"
    CATEGORIES = "categories"


ACHIEVEMENTS: Final = (
    Achievement("dreamer", "Мечтать не вредно", "В списке десять желаний", "🛍️", Metric.WISHES, 10),
    Achievement("wish_granted", "Исполнено", "Отмечена первая покупка", "🎁", Metric.PURCHASED),
    Achievement(
        "treat_yourself",
        "Себя надо баловать",
        "Отмечено двадцать пять покупок",
        "💝",
        Metric.PURCHASED,
        25,
    ),
    Achievement(
        "mindful",
        "Осознанное потребление",
        "Отменено пять покупок, которые оказались не нужны",
        "🧘",
        Metric.CANCELLED,
        5,
    ),
    Achievement(
        "sorted_wishes",
        "Всё разложено",
        "Покупки в пяти разных категориях",
        "📦",
        Metric.CATEGORIES,
        5,
    ),
)
