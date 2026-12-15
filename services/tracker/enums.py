"""
Перечисления трекера
"""

from enum import StrEnum
from typing import Final


class TitleKind(StrEnum):
    """
    Вид отслеживаемого: фильм, сериал, аниме, мультфильм, игра, книга или плейлист

    Плейлист — серия роликов на YouTube: лекции, прохождения.
    """

    MOVIE = "movie"
    SERIES = "series"
    ANIME = "anime"
    CARTOON = "cartoon"
    GAME = "game"
    BOOK = "book"
    PLAYLIST = "playlist"


class TrackStatus(StrEnum):
    """
    Состояние: хочу, в процессе (смотрю, играю, читаю), завершено или брошено
    """

    PLANNED = "planned"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    DROPPED = "dropped"


# Статусы, у которых есть дата окончания: завершённое и брошенное
FINISHED_STATUSES: Final = frozenset({TrackStatus.COMPLETED, TrackStatus.DROPPED})
