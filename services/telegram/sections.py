"""
Разделы приложения, подключённые к боту, и понятный отказ, если раздел не подключён
"""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from services.telegram.contracts import (
    Care,
    Diary,
    Moodboards,
    Museum,
    Notes,
    Planner,
    Publications,
    Roadmap,
    SectionUnavailableError,
    Tracker,
    Wishlist,
)
from services.telegram.workout import WorkoutDiary


class SectionKey(StrEnum):
    """
    Раздел приложения в боте; значение совпадает с полем Sections
    """

    PLANNER = "planner"
    TRACKER = "tracker"
    NOTES = "notes"
    WISHLIST = "wishlist"
    DIARY = "diary"
    ROADMAP = "roadmap"
    MUSEUM = "museum"
    CARE = "care"
    PUBLICATIONS = "publications"
    MOODBOARDS = "moodboards"
    WORKOUT = "workout"


# Что бот отвечает, если адрес раздела не настроен
NOT_CONNECTED: Final[Mapping[SectionKey, str]] = {
    SectionKey.PLANNER: "План дня не подключён к боту",
    SectionKey.TRACKER: "Трекер не подключён к боту",
    SectionKey.NOTES: "Заметки не подключены к боту",
    SectionKey.WISHLIST: "Покупки не подключены к боту",
    SectionKey.DIARY: "Дневник не подключён к боту",
    SectionKey.ROADMAP: "Планы развития не подключены к боту",
    SectionKey.MUSEUM: "Музей не подключён к боту",
    SectionKey.CARE: "Раздел «Здоровье и уход» не подключён к боту",
    SectionKey.PUBLICATIONS: "Публикации не подключены к боту",
    SectionKey.MOODBOARDS: "Мудборды не подключены к боту",
    SectionKey.WORKOUT: "Дневник не подключён: тренировку некуда записать",
}


def require[T](client: T | None, key: SectionKey) -> T:
    """
    Клиент раздела или понятный отказ, если раздел не подключён
    """
    if client is None:
        raise SectionUnavailableError(NOT_CONNECTED[key])
    return client


@dataclass(frozen=True, slots=True)
class Sections:
    """
    Подключённые к боту разделы; None — адрес раздела не настроен
    """

    tracker: Tracker | None = None
    notes: Notes | None = None
    wishlist: Wishlist | None = None
    diary: Diary | None = None
    planner: Planner | None = None
    roadmap: Roadmap | None = None
    museum: Museum | None = None
    care: Care | None = None
    publications: Publications | None = None
    moodboards: Moodboards | None = None
    # Тренировка пишет в дневник; при сборке сервиса это тот же клиент Diary
    workout: WorkoutDiary | None = None

    def connected(self, key: SectionKey) -> bool:
        """
        Подключён ли раздел
        """
        return getattr(self, key.value) is not None
