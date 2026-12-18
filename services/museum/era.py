"""
Век работы по свободной записи года или эпохи: по нему работы группируются
"""

import re
from typing import Final

YEARS_IN_CENTURY: Final = 100
# Века до нашей эры отрицательные; запас с обеих сторон отсекает явные ошибки разбора
MIN_CENTURY: Final = -50
MAX_CENTURY: Final = 30
# Кириллические буквы, похожие на римские цифры: «ХIХ век» с русской раскладки
ROMAN_LOOKALIKES: Final = str.maketrans("ХхІі", "XXII")
# Отдельное слово только из римских цифр и похожих на них букв; «эпоха» сюда не попадёт
ROMAN_WORD: Final = re.compile(r"(?<![^\W\d_])[IVXLХхІі]+(?![^\W\d_])")
# Год из трёх-четырёх цифр: «1889», «ок. 1503», «1650-е», «1503–1519» (берётся первый)
YEAR: Final = re.compile(r"(?<!\d)(\d{3,4})(?!\d)")
# Век римскими цифрами: «XVII век», «конец XIX в.», «XX»
ROMAN_CENTURY: Final = re.compile(r"(?<![A-Za-z])([IVXL]+)(?![A-Za-z])")
# Век арабскими цифрами со словом «век»: «17 век», «5 в. до н. э.»
ARABIC_CENTURY: Final = re.compile(r"(?<!\d)(\d{1,2})\s*(?:век|в\.)", re.IGNORECASE)
BEFORE_COMMON_ERA: Final = re.compile(r"до\s*н\.?\s*э", re.IGNORECASE)
ROMAN_DIGITS: Final = {"I": 1, "V": 5, "X": 10, "L": 50}


def roman_to_int(numeral: str) -> int:
    """
    Перевести римское число в целое с учётом вычитания: IV = 4, XIX = 19
    """
    values = [ROMAN_DIGITS[letter] for letter in numeral]
    return sum(
        -value if index + 1 < len(values) and value < values[index + 1] else value
        for index, value in enumerate(values)
    )


def century_of_year(year: int) -> int:
    """
    Век года: 1900 — ещё XIX век, 1901 — уже XX
    """
    return (year - 1) // YEARS_IN_CENTURY + 1


def _century(text: str) -> int | None:
    """
    Век без учёта эры или None, если в тексте нет ни года, ни века
    """
    if year := YEAR.search(text):
        return century_of_year(int(year.group(1)))
    if roman := ROMAN_CENTURY.search(text):
        return roman_to_int(roman.group(1))
    if arabic := ARABIC_CENTURY.search(text):
        return int(arabic.group(1))
    return None


def latin_numerals(text: str) -> str:
    """
    Заменить кириллические «Х» и «І» на латинские в словах из римских цифр
    """
    return ROMAN_WORD.sub(lambda word: word.group().translate(ROMAN_LOOKALIKES), text)


def century_of(era: str | None) -> int | None:
    """
    Вычислить век из записи года или эпохи; века до нашей эры отрицательные

    Запись, где века не разобрать («Ренессанс») или век вне разумных пределов («3500»),
    остаётся без века.
    """
    if not era:
        return None
    century = _century(latin_numerals(era))
    if not century:
        return None
    signed = -century if BEFORE_COMMON_ERA.search(era) else century
    return signed if MIN_CENTURY <= signed <= MAX_CENTURY else None
