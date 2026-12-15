"""
Перечисления публикаций
"""

from enum import StrEnum


class PublicationStatus(StrEnum):
    """
    Стадия публикации: заготовка, в работе или выложена
    """

    DRAFT = "draft"
    IN_PROGRESS = "in_progress"
    PUBLISHED = "published"


class ReviewKind(StrEnum):
    """
    Вид AI-проверки: вычитка с правкой текста или читательская рецензия
    """

    PROOFREADING = "proofreading"
    READING = "reading"


class VersionSource(StrEnum):
    """
    Происхождение версии текста: авторский снимок или результат вычитки
    """

    AUTHOR = "author"
    PROOFREADING = "proofreading"
