"""
Ачивки командного центра: планы и баги по сервисам
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики командного центра, по которым открываются ачивки
    """

    BUGS = "bugs"
    BUGS_FIXED = "bugs_fixed"
    PLANS_DONE = "plans_done"
    SCREENSHOTS = "screenshots"
    AREAS = "areas"


ACHIEVEMENTS: Final = (
    Achievement("bug_hunter", "Охотница на баги", "Записано десять багов", "🐞", Metric.BUGS, 10),
    Achievement("exterminator", "Дезинсектор", "Закрыто десять багов", "🧹", Metric.BUGS_FIXED, 10),
    Achievement(
        "architect", "Архитектор", "Выполнено двадцать пять планов", "📐", Metric.PLANS_DONE, 25
    ),
    Achievement(
        "show_dont_tell",
        "Лучше один раз увидеть",
        "К пунктам приложено пять скриншотов",
        "🖼️",
        Metric.SCREENSHOTS,
        5,
    ),
    Achievement(
        "whole_octopus",
        "Все щупальца",
        "Пункты есть в восьми разных разделах",
        "🐙",
        Metric.AREAS,
        8,
    ),
)
