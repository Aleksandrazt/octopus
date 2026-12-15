"""
Правила иллюстраций, версий текста и отметки «выложено»
"""

from typing import Final, Protocol

from services.publications.enums import PublicationStatus

# Столько картинок помещается в один альбом поста Telegram, куда пост выкладывают вручную
MAX_ILLUSTRATIONS: Final = 10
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


def ensure_room_for_illustration(count: int) -> None:
    """
    Разрешить ещё одну иллюстрацию, если альбом поста не переполнен
    """
    if count > MAX_ILLUSTRATIONS:
        raise PublicationConflictError(f"В посте не больше {MAX_ILLUSTRATIONS} картинок")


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
