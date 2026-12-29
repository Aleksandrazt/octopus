"""
Быстрая запись с телефона: куда положить текст и как разобрать его на поля раздела
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Final, Self

# Заголовок записи в разделах ограничен 200 символами
TITLE_LIMIT: Final = 200
# Кто посоветовал: «посоветовала Маша», «советует Петя Иванов»
RECOMMENDED: Final = re.compile(
    r"(?:по)?совет(?:овал[аи]?|ует|уют)\s+([^\s,.;:!?—-][^,.;:!?—]*)", re.IGNORECASE
)
PERSON_LIMIT: Final = 100
# Где кончается название: первая запятая, точка с запятой, тире или перевод строки
TITLE_END: Final = re.compile(r",\s|;\s|\s[—–-]\s|\n")
# Знаки, которыми продиктованное первое слово отделяется от остального
WORD_EDGE: Final = ".,:;!?—–-"


class Destination(StrEnum):
    """
    Куда кладётся запись; значение — короткий код для данных кнопки
    """

    MOVIE = "mv"
    SERIES = "sr"
    ANIME = "an"
    CARTOON = "ct"
    BOOK = "bk"
    GAME = "gm"
    AUDIOBOOK = "ab"
    IDEA = "id"
    GOAL = "gl"
    PURCHASE = "by"
    DIARY = "dr"
    DAY = "dy"
    ROADMAP = "rm"
    BUG = "bg"
    ARTWORK = "ar"
    POST = "ps"
    PRESCRIPTION = "rx"


# Первое слово, по которому запись сразу уходит в раздел: «Фильм Дюна, посоветовала Маша»
FIRST_WORDS: Final[Mapping[str, Destination]] = {
    "фильм": Destination.MOVIE,
    "кино": Destination.MOVIE,
    "сериал": Destination.SERIES,
    "аниме": Destination.ANIME,
    "мультфильм": Destination.CARTOON,
    "мультик": Destination.CARTOON,
    "мульт": Destination.CARTOON,
    "книга": Destination.BOOK,
    "книгу": Destination.BOOK,
    "книжка": Destination.BOOK,
    "почитать": Destination.BOOK,
    "прочитать": Destination.BOOK,
    "аудиокнига": Destination.AUDIOBOOK,
    "аудиокнигу": Destination.AUDIOBOOK,
    "послушать": Destination.AUDIOBOOK,
    "игра": Destination.GAME,
    "игру": Destination.GAME,
    "поиграть": Destination.GAME,
    "идея": Destination.IDEA,
    "цель": Destination.GOAL,
    "купить": Destination.PURCHASE,
    "куплю": Destination.PURCHASE,
    "покупка": Destination.PURCHASE,
    "дневник": Destination.DIARY,
    "дело": Destination.DAY,
    "сделать": Destination.DAY,
    "задача": Destination.DAY,
    "план": Destination.ROADMAP,
    "планы": Destination.ROADMAP,
    "развитие": Destination.ROADMAP,
    "баг": Destination.BUG,
    "баги": Destination.BUG,
    "картина": Destination.ARTWORK,
    "картину": Destination.ARTWORK,
    "музей": Destination.ARTWORK,
    "назначение": Destination.PRESCRIPTION,
    "предписание": Destination.PRESCRIPTION,
    "пост": Destination.POST,
    "публикация": Destination.POST,
}


def route(text: str) -> tuple[Destination | None, str]:
    """
    Раздел по первому слову и текст без него; без знакомого слова — None и весь текст

    Одно слово без продолжения разделом не считается: «Фильм» — это просто заметка.
    """
    stripped = text.strip()
    head, _, rest = stripped.partition(" ")
    destination = FIRST_WORDS.get(head.strip(WORD_EDGE).lower())
    rest = rest.strip().lstrip(WORD_EDGE).strip()
    if destination is None or not rest:
        return None, stripped
    return destination, rest


@dataclass(frozen=True, slots=True)
class Capture:
    """
    Записанный текст, разобранный на название, подробности и того, кто посоветовал
    """

    text: str
    title: str
    details: str | None = None
    recommended_by: str | None = None

    @classmethod
    def parse(cls, text: str) -> Self:
        """
        Название — до первой запятой, тире или новой строки, остальное — подробности
        """
        text = text.strip()
        match = TITLE_END.search(text)
        title, details = (text[: match.start()], text[match.end() :]) if match else (text, "")
        person = RECOMMENDED.search(details)
        return cls(
            text=text,
            title=title.strip()[:TITLE_LIMIT].strip() or text[:TITLE_LIMIT],
            details=details.strip() or None,
            recommended_by=person.group(1).strip()[:PERSON_LIMIT] if person else None,
        )
