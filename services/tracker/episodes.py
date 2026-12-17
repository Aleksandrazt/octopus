"""
Номер сезона и серии из имени файла: S01E02, 1x02, «2 сезон 5 серия», «Title - 05»
"""

import re
from dataclasses import dataclass
from pathlib import PurePath
from typing import Final

# Разметка, где есть и сезон, и серия: S01E02, s1.e2, 1x02
SEASON_EPISODE: Final = (
    re.compile(r"(?<![a-z0-9])s(\d{1,2})[ ._-]*e[p]?(\d{1,4})(?!\d)", re.IGNORECASE),
    re.compile(r"(?<![0-9a-z])(\d{1,2})x(\d{1,4})(?![0-9a-z])", re.IGNORECASE),
)
# «2 сезон 14 серия» проверяется раньше «Сезон 2»: иначе номер серии примется за сезон
SEASON: Final = (
    re.compile(r"(?<!\d)(\d{1,2})[ ._-]*(?:season|сезон)", re.IGNORECASE),
    re.compile(r"(?<![a-zа-я0-9])(?:season|сезон)[ ._-]*(\d{1,2})(?!\d)", re.IGNORECASE),
)
# Сначала явные слова, затем аниме-разметка «Title - 05» и «[05]»
EPISODE: Final = (
    re.compile(
        r"(?<![a-zа-я0-9])(?:e|ep|episode|серия|эпизод|часть|part)[ ._-]*(\d{1,4})(?!\d)",
        re.IGNORECASE,
    ),
    re.compile(r"(?<!\d)(\d{1,4})[ ._-]*(?:серия|эпизод|часть)", re.IGNORECASE),
    re.compile(r"\s-\s(\d{1,4})(?:v\d)?(?![0-9a-zа-я])", re.IGNORECASE),
    re.compile(r"\[(\d{1,3})(?:v\d)?\]", re.IGNORECASE),
)


@dataclass(frozen=True, slots=True)
class EpisodeNumber:
    """
    Сезон и серия, найденные в имени файла; ненайденное остаётся пустым
    """

    season: int | None = None
    episode: int | None = None


def _first_number(patterns: tuple[re.Pattern[str], ...], text: str) -> int | None:
    """
    Число из первого совпавшего шаблона
    """
    for pattern in patterns:
        if match := pattern.search(text):
            return int(match.group(1))
    return None


def parse_episode(file_name: str) -> EpisodeNumber:
    """
    Найти сезон и серию в имени файла без расширения

    Номера в имени — только подсказка: серии бывают пропущены, идут не по порядку
    или нумеруются заново, поэтому пользователь правит их вручную.
    """
    stem = PurePath(file_name).stem
    for pattern in SEASON_EPISODE:
        if match := pattern.search(stem):
            return EpisodeNumber(int(match.group(1)), int(match.group(2)))
    return EpisodeNumber(_first_number(SEASON, stem), _first_number(EPISODE, stem))
