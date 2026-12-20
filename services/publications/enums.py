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


class PublicationKind(StrEnum):
    """
    Вид публикации: пост для канала или художественный текст
    """

    POST = "post"
    FICTION = "fiction"


class SourceKind(StrEnum):
    """
    Откуда взялась публикация: позиция трекера, запись заметок или своя заготовка
    """

    TRACKER = "tracker"
    NOTES = "notes"
    NONE = "none"


class ReviewKind(StrEnum):
    """
    Вид сохранённой AI-проверки: вычитка с правкой текста или читательская рецензия

    AI-проверка убрана; перечисление описывает строки, оставшиеся в таблице reviews.
    """

    PROOFREADING = "proofreading"
    READING = "reading"


class VersionSource(StrEnum):
    """
    Происхождение версии текста: авторский снимок или результат прежней AI-вычитки
    """

    AUTHOR = "author"
    PROOFREADING = "proofreading"


class LegacyAIProvider(StrEnum):
    """
    Значения типа ai_provider в базе: AI-проверка убрана, старые записи остаются
    """

    CLAUDE = "claude"
    OPENAI = "openai"
    DEEPSEEK = "deepseek"
