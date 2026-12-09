"""
Перечисления публикаций
"""

from enum import StrEnum


class PublicationStatus(StrEnum):
    """
    Состояние публикации относительно отложенных сообщений Telegram
    """

    DRAFT = "draft"
    SCHEDULING = "scheduling"
    SCHEDULED = "scheduled"
    FAILED = "failed"


class ParseMode(StrEnum):
    """
    Разметка текста публикации в Telegram
    """

    HTML = "html"
    MARKDOWN = "markdown"


class ReviewKind(StrEnum):
    """
    Вид AI-проверки текста
    """

    SPELLING = "spelling"
    FACTS = "facts"
    ANALYSIS = "analysis"


class ReviewMode(StrEnum):
    """
    Форма результата проверки
    """

    REWRITE = "rewrite"
    RECOMMENDATIONS = "recommendations"
