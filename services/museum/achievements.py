"""
Ачивки личного музея
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики музея, по которым открываются ачивки
    """

    WORKS = "works"
    HALLS = "halls"
    CENTURIES = "centuries"
    AUTHORS = "authors"
    KINDS = "kinds"
    PLACES = "places"


ACHIEVEMENTS: Final = (
    Achievement("first_exhibit", "Первый экспонат", "В музее первая работа", "🖼️", Metric.WORKS),
    Achievement(
        "keeper", "Хранительница коллекции", "В музее полсотни работ", "🏛️", Metric.WORKS, 50
    ),
    Achievement("curator", "Куратор", "Собрано три зала", "🗝️", Metric.HALLS, 3),
    Achievement(
        "through_ages",
        "Сквозь века",
        "Работы пяти разных веков",
        "⏳",
        Metric.CENTURIES,
        5,
    ),
    Achievement(
        "connoisseur",
        "Знаток имён",
        "Работы пятнадцати разных авторов",
        "🎨",
        Metric.AUTHORS,
        15,
    ),
    Achievement(
        "all_media",
        "Не только живопись",
        "Работы четырёх разных видов",
        "🗿",
        Metric.KINDS,
        4,
    ),
    Achievement(
        "museum_tourist",
        "Музейная туристка",
        "Работы увидены в пяти разных местах",
        "🧭",
        Metric.PLACES,
        5,
    ),
)
