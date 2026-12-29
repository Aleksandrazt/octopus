"""
Перечисления трекера
"""

from enum import StrEnum
from typing import Final


class TitleKind(StrEnum):
    """
    Вид отслеживаемого: фильм, сериал, аниме, мультфильм, игра, книга, плейлист
    или аудиокнига

    Плейлист — серия роликов на YouTube: лекции, прохождения.
    """

    MOVIE = "movie"
    SERIES = "series"
    ANIME = "anime"
    CARTOON = "cartoon"
    GAME = "game"
    BOOK = "book"
    PLAYLIST = "playlist"
    AUDIOBOOK = "audiobook"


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


class MediaKind(StrEnum):
    """
    Вид файла позиции: видео для просмотра, аудио для прослушивания или документ
    """

    VIDEO = "video"
    DOCUMENT = "document"
    AUDIO = "audio"


class PlaybackState(StrEnum):
    """
    Готовность видео к просмотру в браузере

    Видео в формате, который браузер не играет, или с основной дорожкой не первой
    по счёту, сначала перепаковывается в MP4 — в это время состояние «готовится».
    """

    READY = "ready"
    PREPARING = "preparing"
    FAILED = "failed"


# Виды, у которых аудиофайлы — главы; у фильма или сериала это саундтрек без номера
CHAPTER_KINDS: Final = frozenset({TitleKind.BOOK, TitleKind.AUDIOBOOK})
# Виды позиций из серий: номер серии без явной разметки в имени файла назначается по порядку
EPISODIC_KINDS: Final = frozenset(
    {TitleKind.SERIES, TitleKind.ANIME, TitleKind.CARTOON, TitleKind.PLAYLIST}
)
