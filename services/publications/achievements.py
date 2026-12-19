"""
Ачивки публикаций
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики публикаций, по которым открываются ачивки
    """

    DRAFTS = "drafts"
    PUBLISHED = "published"
    FICTION = "fiction"
    ILLUSTRATIONS = "illustrations"
    QUOTES = "quotes"


ACHIEVEMENTS: Final = (
    Achievement("blank_page", "Чистый лист", "Начата первая заготовка поста", "📝", Metric.DRAFTS),
    Achievement("on_air", "В эфире", "Выложен первый пост", "📣", Metric.PUBLISHED),
    Achievement(
        "voice_online", "Голос в сети", "Выложено десять постов", "🎙️", Metric.PUBLISHED, 10
    ),
    Achievement("storyteller", "Сказочница", "Начат художественный текст", "🐉", Metric.FICTION),
    Achievement(
        "illustrator",
        "Сама себе иллюстратор",
        "К постам добавлено двадцать иллюстраций",
        "🖌️",
        Metric.ILLUSTRATIONS,
        20,
    ),
    Achievement("well_said", "Как сказано!", "В постах десять цитат", "❝", Metric.QUOTES, 10),
)
