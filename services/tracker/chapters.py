"""
Номер тома, главы и фрагмента аудиофайла: из имени файла, а если там пусто — из тегов

Аудиокниги почти всегда нарезаны на десятки файлов: «Глава 05.mp3», «03_02.mp3»,
«01 Предисловие.mp3», «Том 2 Глава 7 (часть 3).mp3». Одна глава может занимать
несколько файлов, поэтому у файла есть ещё и номер фрагмента.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import PurePath
from typing import Final

from services.tracker.schema.media import AudioTags

# Вступление идёт раньше первой главы, даже если файлы пронумерованы вместе с ним
FRONT_MATTER_CHAPTER: Final = 0

# Граница слова: подчёркивание в именах файлов — разделитель, а \b считает его буквой
START: Final = r"(?<![a-zа-яё0-9])"
SPACE: Final = r"[ ._\-№#]*"

CHAPTER: Final = re.compile(
    rf"{START}(?:глава|гл|chapter|chap|ch){SPACE}(\d{{1,4}})(?!\d)", re.IGNORECASE
)
ORDINAL_CHAPTER: Final = re.compile(rf"(?<!\d)(\d{{1,4}})(?:-?я)?{SPACE}глава", re.IGNORECASE)
VOLUME: Final = re.compile(
    rf"{START}(?:том|книга|кн|volume|vol|book|cd|disc|disk|диск){SPACE}(\d{{1,3}})(?!\d)",
    re.IGNORECASE,
)
PART: Final = re.compile(
    rf"{START}(?:часть|ч|фрагмент|part|pt){SPACE}(\d{{1,4}})(?!\d)", re.IGNORECASE
)
TRACK: Final = re.compile(
    rf"{START}(?:track|трек|дорожка|файл){SPACE}(\d{{1,4}})(?!\d)", re.IGNORECASE
)
# Продолжение номера главы: «Глава 5.2», «Глава 5_02», «Глава 5 (2)»
CHAPTER_FRAGMENT: Final = re.compile(r"[ ]?(?:[._\-](\d{1,3})(?!\d)|[(\[](\d{1,3})[)\]])")
# Вступление узнаётся, только если им кончается имя: «Введение в психоанализ» — название книги
FRONT_MATTER: Final = re.compile(
    rf"{START}(?:предисловие|вступление|введение|пролог|от[ _]автора|аннотация"
    r"|prologue|foreword|preface|introduction|intro)"
    r"(?:[ _](?:автора|редактора|переводчика|издателя))?[^a-zа-яё]*$",
    re.IGNORECASE,
)
# Общее число файлов: «1 из 20» — первый файл, а не двадцатый
TOTAL: Final = re.compile(rf"(?<=\d){SPACE}(?:из|of){SPACE}\d{{1,4}}(?!\d)", re.IGNORECASE)
SEPARATORS: Final = " ._-"
# Знак после порядкового номера: «3. Название», «3 - Название»; подчёркивание — просто пробел
INDEX_MARK: Final = re.compile(r" ?[.\-)\]]")
# Номер в начале имени: «03_02 …» — глава и фрагмент, «12 - Название» — глава.
# Больше трёх цифр — это год или название вроде «1984», а не номер
LEADING_PAIR: Final = re.compile(r"^\W*(\d{1,3})[._\-](\d{1,3})(?=$|[ ._\-)\]])")
LEADING: Final = re.compile(r"^\W*(\d{1,3})(?=$|[ ._\-)\]])")
TRAILING_PAIR: Final = re.compile(r"(?:^|[ ._\-(\[])(\d{1,3})[._\-](\d{1,3})[)\]]?$")
TRAILING: Final = re.compile(r"(?:^|[ ._\-(\[])(\d{1,3})[)\]]?$")


@dataclass(frozen=True, slots=True)
class ChapterNumber:
    """
    Место файла в аудиокниге: том, глава и фрагмент главы; ненайденное остаётся пустым
    """

    volume: int | None = None
    chapter: int | None = None
    part: int | None = None


def _number(pattern: re.Pattern[str], text: str) -> int | None:
    """
    Число из первого совпадения шаблона
    """
    match = pattern.search(text)
    return int(match.group(1)) if match else None


def _first_number(patterns: Iterable[re.Pattern[str]], text: str) -> int | None:
    """
    Число по первому подошедшему шаблону
    """
    return next((int(match.group(1)) for p in patterns if (match := p.search(text))), None)


def _named_chapter(text: str) -> ChapterNumber | None:
    """
    Глава, названная словом: «Глава 5», «Часть 2 Глава 5», «Глава 5 часть 2»

    «Часть» перед главой — раздел книги, то есть том, а после главы — её фрагмент.
    """
    chapter = CHAPTER.search(text) or ORDINAL_CHAPTER.search(text)
    if chapter is None:
        return None
    before, after = text[: chapter.start()], text[chapter.end() :]
    volume = _number(VOLUME, before)
    part = _number(PART, after)
    if part is None and (fragment := CHAPTER_FRAGMENT.match(after)):
        part = int(fragment.group(1) or fragment.group(2))
    return ChapterNumber(
        _number(PART, before) if volume is None else volume, int(chapter.group(1)), part
    )


def _front_matter(text: str) -> ChapterNumber | None:
    """
    Предисловие и другие вступления без номера главы
    """
    if FRONT_MATTER.search(text) is None:
        return None
    return ChapterNumber(_number(VOLUME, text), FRONT_MATTER_CHAPTER, _number(PART, text))


def _outer_number(text: str, track: int | None) -> int | None:
    """
    Номер в начале или в конце имени; если числа с обеих сторон, одно из них — название

    В «12 стульев 03» номер последний, в «03 Палата 6» — первый. Решает номер дорожки из
    тегов, затем ведущий ноль, затем знак после первого числа («3. Палата 6»).
    Без этих примет номером считается последнее число.
    """
    leading, trailing = LEADING.search(text), TRAILING.search(text)
    if leading is None or trailing is None:
        found = leading or trailing
        return int(found.group(1)) if found else None
    first, last = leading.group(1), trailing.group(1)
    if track in (int(first), int(last)):
        return track
    if first.startswith("0") != last.startswith("0"):
        return int(first if first.startswith("0") else last)
    return int(first if INDEX_MARK.match(text, leading.end(1)) else last)


def _section_number(section: re.Match[str], volume: int | None) -> ChapterNumber:
    """
    Номер из имени со словом «часть»: «Часть 1 - 02», «03 часть 2», «Часть 3»

    С номером после неё часть — раздел книги, то есть том, а с номером перед ней — фрагмент.
    """
    text, part = section.string, int(section.group(1))
    before = text[: section.start()].strip(SEPARATORS)
    after = text[section.end() :].strip(SEPARATORS)
    if (number := _first_number((TRACK, LEADING), after)) is not None:
        # «Часть 3 (2)» — второй файл той же части, а под томом часть сама становится главой
        if volume is not None or after.startswith(("(", "[")):
            return ChapterNumber(volume, part, number)
        return ChapterNumber(part, number)
    if (chapter := _first_number((TRACK, LEADING), before)) is not None:
        return ChapterNumber(volume, chapter, part)
    return ChapterNumber(volume, part)


def _bare_number(text: str, track: int | None) -> ChapterNumber | None:
    """
    Номер без слова «глава»: «Часть 3», «Трек 7», «03_02», «12 - Название», «Дюна 07»
    """
    text = TOTAL.sub("", text)
    volume_match = VOLUME.search(text)
    volume = int(volume_match.group(1)) if volume_match else None
    rest = (
        f"{text[: volume_match.start()]} {text[volume_match.end() :]}".strip(SEPARATORS)
        if volume_match
        else text
    )
    if section := PART.search(rest):
        return _section_number(section, volume)
    for pattern in (LEADING_PAIR, TRAILING_PAIR):
        if pair := pattern.search(rest):
            return ChapterNumber(volume, int(pair.group(1)), int(pair.group(2)))
    chapter = _number(TRACK, rest)
    if chapter is None:
        chapter = _outer_number(rest, track)
    return None if volume is None and chapter is None else ChapterNumber(volume, chapter)


def parse_chapter(file_name: str, tags: AudioTags | None = None) -> ChapterNumber:
    """
    Найти том, главу и фрагмент аудиофайла

    Названная глава точнее порядкового номера: в «07 Глава 5.mp3» это пятая глава,
    а «007.mp3» с тегом «Глава 5» — тоже пятая. Теги без имени главы нужны, только
    если в имени файла номера нет совсем.
    """
    tags = tags or AudioTags()
    stem = PurePath(file_name).stem
    title = tags.title or ""
    named = (
        _named_chapter(stem) or _front_matter(stem) or _named_chapter(title) or _front_matter(title)
    )
    if named is not None:
        return named
    bare = _bare_number(stem, tags.track) or ChapterNumber()
    if bare.chapter is not None or tags.track is None:
        return bare
    return ChapterNumber(tags.disc if bare.volume is None else bare.volume, tags.track)
