"""
Правила иллюстраций, версий текста и отметки «выложено»
"""

from typing import Protocol

from services.publications.enums import PublicationStatus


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
