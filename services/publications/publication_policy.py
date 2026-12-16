"""
Правила иллюстраций, версий текста и отметки «выложено»
"""

from typing import Final, Protocol

from services.publications.enums import PublicationStatus

# Вычитка правит точечно: ответ заметно короче исходника означает, что модель его оборвала
MIN_PROOFREAD_SHARE: Final = 0.8


class PublicationConflictError(Exception):
    """
    Операция недопустима в текущем состоянии публикации
    """


class PublicationState(Protocol):
    """
    Поля публикации, от которых зависят правила
    """

    status: PublicationStatus


class VersionText(Protocol):
    """
    Текст сохранённой версии
    """

    text: str


def ensure_published(publication: PublicationState) -> None:
    """
    Разрешить запись в дневник только для выложенной публикации
    """
    if publication.status != PublicationStatus.PUBLISHED:
        raise PublicationConflictError("В дневник попадает только выложенная публикация")


def needs_snapshot(text: str, latest: VersionText | None) -> bool:
    """
    Сохранять текст версией, только если он непустой и отличается от последней версии
    """
    return bool(text.strip()) and (latest is None or latest.text != text)


def is_complete_proofreading(source_length: int, result_length: int) -> bool:
    """
    Похож ли вычитанный текст на полный: его длина не меньше заданной доли исходной
    """
    return result_length >= source_length * MIN_PROOFREAD_SHARE
