"""
Ответы API ачивок
"""

from collections.abc import Sequence
from datetime import date
from typing import Self
from uuid import UUID

from pydantic import BaseModel

from services.achievements.contracts import AchievementData


class ReadAchievement(BaseModel):
    """
    Ачивка на странице: закрытая не раскрывает название и условие, чтобы остаться сюрпризом
    """

    id_: UUID
    source: str
    unlocked: bool
    unlocked_on: date | None
    title: str | None
    description: str | None
    icon: str | None

    @classmethod
    def from_data(cls, data: AchievementData) -> Self:
        """
        Показать открытую ачивку целиком, а у закрытой — только раздел
        """
        unlocked = data.unlocked_on is not None
        return cls(
            id_=data.id_,
            source=data.source,
            unlocked=unlocked,
            unlocked_on=data.unlocked_on,
            title=data.title if unlocked else None,
            description=data.description if unlocked else None,
            icon=data.icon if unlocked else None,
        )


class AchievementBoard(BaseModel):
    """
    Все ачивки страницы: сколько открыто из скольких и сами ачивки
    """

    unlocked: int
    total: int
    items: list[ReadAchievement]

    @classmethod
    def from_data(cls, items: Sequence[AchievementData]) -> Self:
        """
        Собрать страницу из сохранённых ачивок
        """
        read = [ReadAchievement.from_data(item) for item in items]
        return cls(unlocked=sum(item.unlocked for item in read), total=len(read), items=read)


class SyncResult(BaseModel):
    """
    Итог опроса разделов: ачивки, полученные сейчас, и разделы, которые не ответили
    """

    unlocked: list[ReadAchievement]
    unreachable: list[str]
