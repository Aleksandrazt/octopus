"""
Прогресс ачивок сервиса по его данным
"""

from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from services.common.achievements.catalog import Achievement, check_catalog
from services.common.achievements.queries import MetricQueries, MetricReader
from services.common.db.transactions import Transactions


@dataclass(frozen=True, slots=True)
class AchievementState:
    """
    Ачивка и её прогресс: значение метрики, ограниченное целью
    """

    achievement: Achievement
    progress: int

    @property
    def reached(self) -> bool:
        """
        Цель ачивки достигнута
        """
        return self.progress >= self.achievement.goal


class AchievementBoard:
    """
    Считает прогресс ачивок сервиса одной транзакцией чтения
    """

    def __init__(
        self,
        engine: Transactions[AsyncSession],
        achievements: Sequence[Achievement],
        metrics: MetricQueries,
    ) -> None:
        """
        Проверить каталог и запомнить движок, ачивки и запросы метрик
        """
        check_catalog(achievements, metrics.keys())
        self._engine = engine
        self._achievements = tuple(achievements)
        used = {achievement.metric for achievement in achievements}
        self._metrics = {name: query for name, query in metrics.items() if name in used}

    async def progress(self) -> list[AchievementState]:
        """
        Прогресс каждой ачивки каталога в порядке объявления
        """
        async with self._engine.transaction() as session:
            values = await MetricReader(session).values(self._metrics)
        return [
            AchievementState(achievement, min(values[achievement.metric], achievement.goal))
            for achievement in self._achievements
        ]
