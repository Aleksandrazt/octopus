"""
Ачивки заметок, идей и целей
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики заметок, по которым открываются ачивки
    """

    NOTES = "notes"
    IDEAS = "ideas"
    GOALS = "goals"
    GOALS_DONE = "goals_done"
    STEPS_DONE = "steps_done"
    FOLDERS = "folders"
    TAGS = "tags"


ACHIEVEMENTS: Final = (
    Achievement("first_thought", "Мысль поймана", "Записана первая заметка", "✏️", Metric.NOTES),
    Achievement(
        "idea_factory", "Фабрика идей", "Записано двадцать пять идей", "💡", Metric.IDEAS, 25
    ),
    Achievement("goal_set", "Курс задан", "Поставлена первая цель", "🎯", Metric.GOALS),
    Achievement(
        "goal_done", "Сказано — сделано", "Достигнута первая цель", "🏆", Metric.GOALS_DONE
    ),
    Achievement(
        "dream_team",
        "Мечты сбываются",
        "Достигнуто пять целей",
        "🌟",
        Metric.GOALS_DONE,
        5,
    ),
    Achievement(
        "step_by_step",
        "Шаг за шагом",
        "Выполнено пятьдесят шагов к целям",
        "👣",
        Metric.STEPS_DONE,
        50,
    ),
    Achievement("tidy_mind", "Порядок в голове", "Заведено пять папок", "🗂️", Metric.FOLDERS, 5),
    Achievement(
        "hashtag_master",
        "Повелительница тегов",
        "У заметок двадцать разных тегов",
        "#️⃣",
        Metric.TAGS,
        20,
    ),
)
