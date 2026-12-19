"""
Ачивки трекера фильмов, сериалов, игр и книг
"""

from enum import StrEnum
from typing import Final

from services.common.achievements.catalog import Achievement


class Metric(StrEnum):
    """
    Метрики трекера, по которым открываются ачивки
    """

    COMPLETED = "completed"
    BOOKS = "books"
    MOVIES = "movies"
    SERIES = "series"
    GAMES = "games"
    COMPLETED_KINDS = "completed_kinds"
    RATED = "rated"
    QUOTES = "quotes"
    DROPPED = "dropped"
    RECOMMENDED = "recommended"


ACHIEVEMENTS: Final = (
    Achievement(
        "first_finish", "Есть контакт", "Отмечено первое завершённое", "✅", Metric.COMPLETED
    ),
    Achievement("bookworm", "Книжный червь", "Прочитано десять книг", "📚", Metric.BOOKS, 10),
    Achievement(
        "cinephile", "Киноман", "Просмотрено двадцать пять фильмов", "🍿", Metric.MOVIES, 25
    ),
    Achievement("binge", "Ещё одну серию", "Досмотрено пять сериалов", "📺", Metric.SERIES, 5),
    Achievement("final_boss", "Финальный босс", "Пройдено пять игр", "🎮", Metric.GAMES, 5),
    Achievement(
        "omnivore",
        "Всеядность",
        "Завершены произведения четырёх разных видов",
        "🌈",
        Metric.COMPLETED_KINDS,
        4,
    ),
    Achievement("critic", "Строгий критик", "Поставлено тридцать оценок", "⭐", Metric.RATED, 30),
    Achievement("quote_keeper", "Цитатник", "Сохранено двадцать цитат", "💬", Metric.QUOTES, 20),
    Achievement(
        "life_is_short",
        "Жизнь слишком коротка",
        "Брошено три скучных произведения",
        "🚪",
        Metric.DROPPED,
        3,
    ),
    Achievement(
        "good_advice",
        "Совет друга",
        "Завершено пять произведений, которые кто-то посоветовал",
        "🤝",
        Metric.RECOMMENDED,
        5,
    ),
)
