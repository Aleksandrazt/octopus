"""
Перечисления командного центра: виды записей и сервисы, по которым они разложены
"""

from collections.abc import Mapping
from enum import StrEnum
from typing import Final


class TaskKind(StrEnum):
    """
    Вид записи: пункт плана или замеченный баг
    """

    PLAN = "plan"
    BUG = "bug"


class Area(StrEnum):
    """
    Сервис «Осьминога», к которому относится запись; порядок объявления — порядок в списке
    """

    GENERAL = "general"
    CENTER = "center"
    DEVELOPMENT = "development"
    PLANNER = "planner"
    NOTES = "notes"
    PUBLICATIONS = "publications"
    DIARY = "diary"
    MUSEUM = "museum"
    MOODBOARDS = "moodboards"
    CARE = "care"
    MEDIA = "media"
    TRACKER = "tracker"
    WISHLIST = "wishlist"
    CREDENTIALS = "credentials"
    TELEGRAM = "telegram"
    EXPORTER = "exporter"


AREA_TITLES: Final[Mapping[Area, str]] = {
    Area.GENERAL: "Общее",
    Area.CENTER: "Командный центр",
    Area.DEVELOPMENT: "Разработка",
    Area.PLANNER: "План дня",
    Area.NOTES: "Заметки",
    Area.PUBLICATIONS: "Публикации",
    Area.DIARY: "Дневник",
    Area.MUSEUM: "Личный музей",
    Area.MOODBOARDS: "Мудборды",
    Area.CARE: "Здоровье и уход",
    Area.MEDIA: "Фото и видео",
    Area.TRACKER: "Трекер",
    Area.WISHLIST: "Покупки",
    Area.CREDENTIALS: "Учётные данные",
    Area.TELEGRAM: "Telegram",
    Area.EXPORTER: "Перенос данных",
}
