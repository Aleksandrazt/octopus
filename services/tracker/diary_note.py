"""
Текст записи дневника о завершённой позиции и о цитате из неё
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Final
from uuid import UUID

from services.common.diary.client import QUOTE_AUTHOR_FIELD, QUOTE_SOURCE_FIELD
from services.common.diary.delivery import DiaryNote, NoteImage, diary_title
from services.tracker.enums import TitleKind

DONE_VERBS: Final[Mapping[TitleKind, str]] = {
    TitleKind.MOVIE: "Посмотрела фильм",
    TitleKind.SERIES: "Досмотрела сериал",
    TitleKind.ANIME: "Досмотрела аниме",
    TitleKind.CARTOON: "Посмотрела мультфильм",
    TitleKind.GAME: "Прошла игру",
    TitleKind.BOOK: "Прочитала книгу",
    TitleKind.PLAYLIST: "Досмотрела плейлист",
    TitleKind.AUDIOBOOK: "Прослушала аудиокнигу",
}

CREATOR_LABELS: Final[Mapping[TitleKind, str]] = {
    TitleKind.MOVIE: "Режиссёр",
    TitleKind.SERIES: "Режиссёр",
    TitleKind.ANIME: "Студия",
    TitleKind.CARTOON: "Режиссёр",
    TitleKind.GAME: "Разработчик",
    TitleKind.BOOK: "Автор",
    TitleKind.PLAYLIST: "Канал",
    TitleKind.AUDIOBOOK: "Автор",
}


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


def note_title(item: FinishedItem) -> str:
    """
    Заголовок вида «Прочитала книгу «Тихий Дон»» в пределах длины заголовка дневника
    """
    return diary_title(f"{DONE_VERBS[item.kind]} «{item.title}»")


def fact_lines(item: FinishedItem) -> list[str]:
    """
    Сведения о позиции строками «Подпись: значение» без пустых значений
    """
    facts = [
        (CREATOR_LABELS[item.kind], item.creator),
        ("Год", item.year),
        ("Жанры", ", ".join(item.genres)),
        ("Платформа", item.platform),
        ("Оценка", f"{item.rating}/10" if item.rating is not None else None),
    ]
    return [f"{label}: {value}" for label, value in facts if value]


def note_text(item: FinishedItem) -> str:
    """
    Сведения о позиции строками и мысли о ней отдельным абзацем
    """
    paragraphs = ["\n".join(fact_lines(item)), (item.comment or "").strip()]
    return "\n\n".join(paragraph for paragraph in paragraphs if paragraph)


def diary_note(item: FinishedItem, today: date) -> DiaryNote:
    """
    Собрать запись дневника за день окончания или за сегодня, если дата не указана
    """
    return DiaryNote(
        entry_date=item.finished_at or today,
        title=note_title(item),
        text=note_text(item),
        images=item.images,
    )


@dataclass(frozen=True, slots=True)
class QuotedItem:
    """
    Цитата и поля позиции, из которых собирается запись дневника
    """

    kind: TitleKind
    title: str
    creator: str | None
    text: str
    source: str | None


def quote_source(quote: QuotedItem) -> str:
    """
    Источник цитаты для подписи: название позиции и, если указано, место в ней
    """
    return f"{quote.title}, {quote.source}" if quote.source else quote.title


def quote_values(quote: QuotedItem) -> dict[str, str]:
    """
    Значения полей типа «Цитата»: автор позиции и источник, без пустых
    """
    values = {QUOTE_AUTHOR_FIELD: quote.creator, QUOTE_SOURCE_FIELD: quote_source(quote)}
    return {field: value for field, value in values.items() if value}


def quote_note_title(quote: QuotedItem) -> str:
    """
    Заголовок обычной записи вида «Цитата из «Тихий Дон»»
    """
    return diary_title(f"Цитата из «{quote.title}»")


def quote_note_text(quote: QuotedItem) -> str:
    """
    Текст обычной записи: цитата в кавычках, её источник и автор позиции отдельным абзацем
    """
    quoted = f"«{quote.text.strip()}»" + (f"\n— {quote.source}" if quote.source else "")
    creator = f"{CREATOR_LABELS[quote.kind]}: {quote.creator}" if quote.creator else ""
    return "\n\n".join(paragraph for paragraph in (quoted, creator) if paragraph)


def quote_diary_note(quote: QuotedItem, today: date, template_id: UUID | None) -> DiaryNote:
    """
    Собрать запись дневника с цитатой за сегодняшний день

    С типом «Цитата» запись хранит голый текст цитаты, а автора и источник — в полях типа,
    заголовка у неё нет. Без такого типа в дневнике запись обычная.
    """
    if template_id is None:
        return DiaryNote(
            entry_date=today,
            title=quote_note_title(quote),
            text=quote_note_text(quote),
            images=(),
        )
    return DiaryNote(
        entry_date=today,
        title=None,
        text=quote.text.strip(),
        images=(),
        template_id=template_id,
        values=quote_values(quote),
    )
