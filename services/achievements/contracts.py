"""
Контракты, нужные сценариям Achievements: разделы, дневник и хранилище
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Protocol
from uuid import UUID


class SourceUnavailableError(Exception):
    """
    Раздел не ответил или прислал непонятный ответ; его ачивки обновятся при следующем опросе
    """


@dataclass(frozen=True, slots=True)
class SourceAchievement:
    """
    Ачивка, которую объявил раздел, и её прогресс по данным раздела
    """

    code: str
    title: str
    description: str
    icon: str
    goal: int
    progress: int


class AchievementSource(Protocol):
    """
    Раздел, который отдаёт свои ачивки с прогрессом
    """

    async def achievements(self) -> list[SourceAchievement]:
        """
        Возвращает ачивки раздела; сбой — SourceUnavailableError
        """
        ...


class DiaryEntries(Protocol):
    """
    Дневник, куда пишется запись о полученной ачивке
    """

    async def create_entry(
        self,
        entry_date: date,
        title: str | None,
        text: str,
        template_id: UUID | None = None,
        values: Mapping[str, str] | None = None,
    ) -> UUID:
        """
        Создаёт запись за дату и возвращает её UUID
        """
        ...

    async def achievement_template(self) -> UUID | None:
        """
        Тип записи «Ачивка», записи которого не засчитываются как активность, или None
        """
        ...


class AchievementData(Protocol):
    """
    Поля сохранённой ачивки независимо от способа хранения
    """

    id_: UUID
    source: str
    code: str
    title: str
    description: str
    icon: str
    goal: int
    progress: int
    unlocked_on: date | None
    diary_entry_id: UUID | None


class Achievements(Protocol):
    """
    Операции хранения ачивок
    """

    async def save_progress(
        self, source: str, items: Sequence[SourceAchievement], today: date
    ) -> None:
        """
        Сохраняет прогресс ачивок раздела и открывает достигнутые сегодняшним днём
        """
        ...

    async def forget_locked(self, source: str, keep: Collection[str]) -> None:
        """
        Удаляет закрытые ачивки раздела, которых больше нет в его каталоге
        """
        ...

    async def unlocked_ids(self) -> set[UUID]:
        """
        Возвращает идентификаторы открытых ачивок
        """
        ...

    async def board(self, sources: Collection[str]) -> Sequence[AchievementData]:
        """
        Возвращает открытые ачивки и закрытые ачивки подключённых разделов
        """
        ...

    async def awaiting_diary(self) -> Sequence[AchievementData]:
        """
        Возвращает открытые ачивки без записи в дневнике, старые первыми
        """
        ...

    async def remember_entry(self, achievement_id: UUID, entry_id: UUID) -> None:
        """
        Запоминает запись дневника о получении ачивки
        """
        ...
