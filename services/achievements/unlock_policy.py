"""
Правила получения ачивки и записи о ней в дневнике
"""

from datetime import date
from typing import Final

from services.achievements.contracts import AchievementData, SourceAchievement
from services.common.constant.enums import Service

# Названия разделов для записи в дневнике
SOURCE_TITLES: Final = {
    Service.DIARY: "Дневник",
    Service.TRACKER: "Трекер",
    Service.NOTES: "Заметки",
    Service.PUBLICATIONS: "Публикации",
    Service.PLANNER: "План дня",
    Service.MUSEUM: "Личный музей",
    Service.CARE: "Здоровье и уход",
    Service.WISHLIST: "Покупки",
    Service.ROADMAP: "Командный центр",
}


def unlock_day(item: SourceAchievement, today: date) -> date | None:
    """
    День получения ачивки: сегодня, если цель достигнута, иначе None

    Уже открытая ачивка этот день не меняет: хранилище оставляет первый день получения,
    даже если позже прогресс упал, например после удаления записей.
    """
    return today if item.progress >= item.goal else None


def diary_title(achievement: AchievementData) -> str:
    """
    Заголовок записи дневника о полученной ачивке
    """
    return f"Ачивка «{achievement.title}»"


def diary_section(achievement: AchievementData) -> str:
    """
    Название раздела, в котором получена ачивка
    """
    return SOURCE_TITLES.get(achievement.source, achievement.source)


def diary_text(achievement: AchievementData, *, with_section: bool) -> str:
    """
    Текст записи дневника: значок и за что получена

    Раздел дописывается в текст, только когда у записи нет поля для него: у типа «Ачивка»
    раздел лежит в поле, и в тексте он бы повторился.
    """
    text = f"{achievement.icon} {achievement.description}."
    return f"{text}\n\nРаздел: {diary_section(achievement)}" if with_section else text
