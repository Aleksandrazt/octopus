"""
Разбор HTML-выгрузки полки «Прочитано» с LiveLib
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date
from html.parser import HTMLParser
from typing import Final

from services.tracker.enums import TitleKind, TrackStatus
from services.tracker.models.item import CREATOR_LENGTH, TITLE_LENGTH
from services.tracker.schema.item import ImportedItem

IMPORT_KEY_PREFIX: Final = "livelib"
# LiveLib ставит от одной до пяти звёзд, в трекере шкала из десяти
RATING_SCALE: Final = 2
BOOK_LINK: Final = re.compile(r"livelib\.ru/book/(\d+)")
AUTHOR_LINK: Final = re.compile(r"livelib\.ru/author/\d+")
# Класс звёзд вида r40-darkgreen: десятки — число звёзд
RATING_CLASS: Final = re.compile(r"^r(\d)0-")
MONTH_HEADING: Final = re.compile(r"^\s*(\w+)\s+(\d{4})")
MONTHS: Final[Mapping[str, int]] = {
    name: number
    for number, name in enumerate(
        (
            "январь",
            "февраль",
            "март",
            "апрель",
            "май",
            "июнь",
            "июль",
            "август",
            "сентябрь",
            "октябрь",
            "ноябрь",
            "декабрь",
        ),
        start=1,
    )
}


@dataclass(frozen=True, slots=True)
class ReadBook:
    """
    Прочитанная книга из выгрузки
    """

    book_id: str
    title: str
    url: str
    authors: tuple[str, ...]
    stars: int | None
    read_month: date | None

    def to_item(self) -> ImportedItem:
        """
        Перевести книгу в завершённую позицию трекера с оценкой из десяти
        """
        return ImportedItem(
            kind=TitleKind.BOOK,
            title=self.title[:TITLE_LENGTH],
            status=TrackStatus.COMPLETED,
            rating=self.stars * RATING_SCALE if self.stars else None,
            creator=", ".join(self.authors)[:CREATOR_LENGTH] or None,
            url=self.url,
            finished_at=self.read_month,
            import_key=f"{IMPORT_KEY_PREFIX}:{self.book_id}",
        )


def month_of(heading: str) -> date | None:
    """
    Первое число месяца из заголовка вида «Декабрь 2026 г.»
    """
    match = MONTH_HEADING.match(heading)
    if match is None or (month := MONTHS.get(match[1].casefold())) is None:
        return None
    return date(int(match[2]), month, 1)


@dataclass(slots=True)
class _Row:
    """
    Строка таблицы, собираемая по ходу разбора
    """

    book_id: str | None = None
    url: str | None = None
    title: list[str] = field(default_factory=list)
    authors: list[list[str]] = field(default_factory=list)
    stars: int | None = None


class _ShelfParser(HTMLParser):
    """
    Проходит таблицу полки: заголовки месяцев и строки книг
    """

    def __init__(self) -> None:
        """
        Подготовить пустой результат и состояние разбора
        """
        super().__init__(convert_charrefs=True)
        self.books: list[ReadBook] = []
        self._month: date | None = None
        self._heading: list[str] | None = None
        self._row: _Row | None = None
        self._capture: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        """
        Начать строку, заголовок месяца, название или автора по открывающему тегу
        """
        attributes = {name: value or "" for name, value in attrs}
        if tag == "tr":
            self._row = _Row()
        elif tag == "h2":
            self._heading = []
        elif tag == "span" and self._row is not None:
            if match := RATING_CLASS.match(attributes.get("class", "")):
                self._row.stars = int(match[1])
        elif tag == "a" and self._row is not None:
            self._start_link(self._row, attributes.get("href", ""))

    def _start_link(self, row: _Row, href: str) -> None:
        """
        Начать сбор текста ссылки на книгу или автора
        """
        if (book := BOOK_LINK.search(href)) and row.book_id is None:
            row.book_id, row.url = book[1], href
            self._capture = row.title
        elif AUTHOR_LINK.search(href):
            row.authors.append([])
            self._capture = row.authors[-1]

    def handle_endtag(self, tag: str) -> None:
        """
        Закончить ссылку, заголовок месяца или строку книги
        """
        if tag == "a":
            self._capture = None
        elif tag == "h2" and self._heading is not None:
            self._month = month_of("".join(self._heading))
            self._heading = None
        elif tag == "tr" and self._row is not None:
            self._finish_row(self._row)
            self._row = None

    def handle_data(self, data: str) -> None:
        """
        Накопить текст текущей ссылки или заголовка
        """
        if self._capture is not None:
            self._capture.append(data)
        if self._heading is not None:
            self._heading.append(data)

    def _finish_row(self, row: _Row) -> None:
        """
        Сохранить книгу, если в строке была ссылка на неё с названием
        """
        title = " ".join("".join(row.title).split())
        if row.book_id is None or row.url is None or not title:
            return
        authors = tuple(name for part in row.authors if (name := " ".join("".join(part).split())))
        self.books.append(ReadBook(row.book_id, title, row.url, authors, row.stars, self._month))


def parse_read_shelf(html: str) -> list[ReadBook]:
    """
    Разобрать выгрузку полки и вернуть книги по порядку, без повторов одной книги
    """
    parser = _ShelfParser()
    parser.feed(html)
    parser.close()
    unique: dict[str, ReadBook] = {}
    for book in parser.books:
        unique.setdefault(book.book_id, book)
    return list(unique.values())
