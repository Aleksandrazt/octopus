"""
Текст записи дневника о завершённой позиции
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Final
from uuid import UUID

from services.tracker.enums import TitleKind

DIARY_TITLE_LENGTH: Final = 200
# Сколько первых кадров позиции прикрепить к записи дневника
MAX_DIARY_IMAGES: Final = 3

DONE_VERBS: Final[Mapping[TitleKind, str]] = {
    TitleKind.MOVIE: "Посмотрела фильм",
    TitleKind.SERIES: "Досмотрела сериал",
    TitleKind.ANIME: "Досмотрела аниме",
    TitleKind.CARTOON: "Посмотрела мультфильм",
    TitleKind.GAME: "Прошла игру",
    TitleKind.BOOK: "Прочитала книгу",
    TitleKind.PLAYLIST: "Досмотрела плейлист",
}

CREATOR_LABELS: Final[Mapping[TitleKind, str]] = {
    TitleKind.MOVIE: "Режиссёр",
    TitleKind.SERIES: "Режиссёр",
    TitleKind.ANIME: "Студия",
    TitleKind.CARTOON: "Режиссёр",
    TitleKind.GAME: "Разработчик",
    TitleKind.BOOK: "Автор",
    TitleKind.PLAYLIST: "Канал",
}


@dataclass(frozen=True, slots=True)
class NoteImage:
    """
    Изображение позиции для записи дневника
    """

    id_: UUID
    content_type: str
    caption: str | None


@dataclass(frozen=True, slots=True)
class FinishedItem:
    """
    Поля завершённой позиции, из которых собирается запись дневника
    """

    kind: TitleKind
    title: str
    rating: int | None
    creator: str | None
    year: int | None
    genres: Sequence[str]
    platform: str | None
    comment: str | None
    finished_at: date | None
    images: Sequence[NoteImage]


@dataclass(frozen=True, slots=True)
class DiaryNote:
    """
    Запись дневника: дата, заголовок, текст и прикрепляемые изображения
    """

    entry_date: date
    title: str
    text: str
    images: Sequence[NoteImage]


def note_title(item: FinishedItem) -> str:
    """
    Заголовок вида «Прочитала книгу «Тихий Дон»» в пределах длины заголовка дневника
    """
    title = f"{DONE_VERBS[item.kind]} «{item.title}»"
    return title if len(title) <= DIARY_TITLE_LENGTH else f"{title[: DIARY_TITLE_LENGTH - 1]}…"


def note_text(item: FinishedItem) -> str:
    """
    Сведения о позиции строками и мысли о ней отдельным абзацем
    """
    facts = [
        (CREATOR_LABELS[item.kind], item.creator),
        ("Год", item.year),
        ("Жанры", ", ".join(item.genres)),
        ("Платформа", item.platform),
        ("Оценка", f"{item.rating}/10" if item.rating is not None else None),
    ]
    lines = [f"{label}: {value}" for label, value in facts if value]
    paragraphs = ["\n".join(lines), (item.comment or "").strip()]
    return "\n\n".join(paragraph for paragraph in paragraphs if paragraph)


def diary_note(item: FinishedItem, today: date) -> DiaryNote:
    """
    Собрать запись дневника за день окончания или за сегодня, если дата не указана
    """
    return DiaryNote(
        entry_date=item.finished_at or today,
        title=note_title(item),
        text=note_text(item),
        images=item.images[:MAX_DIARY_IMAGES],
    )
