"""
Сценарии ачивок: опрос разделов, получение ачивок и записи о них в дневнике
"""

import asyncio
import logging
from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import date

from services.achievements.contracts import (
    AchievementData,
    Achievements,
    AchievementSource,
    DiaryEntries,
    SourceAchievement,
    SourceUnavailableError,
)
from services.achievements.unlock_policy import diary_section, diary_text, diary_title
from services.common.diary.client import ACHIEVEMENT_SECTION_FIELD, DiaryUnavailableError

logger = logging.getLogger(__name__)

type AchievementsUnit = Callable[[], AbstractAsyncContextManager[Achievements]]


@dataclass(frozen=True, slots=True)
class SyncReport:
    """
    Итог опроса: ачивки, полученные при нём, и разделы, которые не ответили
    """

    unlocked: Sequence[AchievementData]
    unreachable: Sequence[str]


class AchievementService:
    """
    Собирает ачивки подключённых разделов и пишет о полученных в дневник

    Опросы идут по одному: фоновый и ручной не пересекаются, поэтому запись о ачивке
    в дневнике не создаётся дважды.
    """

    def __init__(
        self,
        unit: AchievementsUnit,
        sources: Mapping[str, AchievementSource],
        diary: DiaryEntries | None,
        today: Callable[[], date],
    ) -> None:
        """
        Сохранить хранилище, разделы, дневник и источник сегодняшней даты
        """
        self._unit = unit
        self._sources = dict(sources)
        self._diary = diary
        self._today = today
        self._lock = asyncio.Lock()

    @property
    def sources(self) -> list[str]:
        """
        Подключённые разделы
        """
        return sorted(self._sources)

    async def board(self) -> Sequence[AchievementData]:
        """
        Открытые ачивки и закрытые ачивки подключённых разделов
        """
        async with self._unit() as store:
            return await store.board(self._sources.keys())

    async def sync(self) -> SyncReport:
        """
        Опросить разделы, сохранить прогресс и записать в дневник полученные ачивки
        """
        async with self._lock:
            fetched = await self._fetch_all()
            unlocked = await self._save(fetched)
            await self._record_in_diary()
        unreachable = sorted(source for source, items in fetched.items() if items is None)
        return SyncReport(unlocked, unreachable)

    async def sync_quietly(self) -> None:
        """
        Фоновый опрос: итог нужен только в журнале
        """
        report = await self.sync()
        for achievement in report.unlocked:
            logger.info("Получена ачивка %s:%s", achievement.source, achievement.code)

    async def _fetch_all(self) -> dict[str, list[SourceAchievement] | None]:
        """
        Опросить разделы параллельно; не ответивший раздел получает None
        """
        async with asyncio.TaskGroup() as group:
            tasks = {
                name: group.create_task(self._fetch(name, source))
                for name, source in self._sources.items()
            }
        return {name: task.result() for name, task in tasks.items()}

    @staticmethod
    async def _fetch(name: str, source: AchievementSource) -> list[SourceAchievement] | None:
        """
        Ачивки одного раздела; сбой раздела не мешает остальным
        """
        try:
            return await source.achievements()
        except SourceUnavailableError as error:
            logger.warning("Ачивки раздела %s не получены: %s", name, error)
            return None

    async def _save(
        self, fetched: Mapping[str, list[SourceAchievement] | None]
    ) -> list[AchievementData]:
        """
        Сохранить прогресс ответивших разделов и вернуть ачивки, полученные сейчас
        """
        today = self._today()
        async with self._unit() as store:
            before = await store.unlocked_ids()
            for source, items in fetched.items():
                if items is None:
                    continue
                await store.save_progress(source, items, today)
                await store.forget_locked(source, {item.code for item in items})
            return [
                achievement
                for achievement in await store.board(self._sources.keys())
                if achievement.unlocked_on is not None and achievement.id_ not in before
            ]

    async def _record_in_diary(self) -> None:
        """
        Записать в дневник полученные ачивки, о которых записи ещё нет

        Без дневника записи ждут: когда его подключат, они появятся за дни получения.
        Недоступный дневник прерывает запись до следующего опроса. Записи идут с типом
        «Ачивка», чтобы не засчитываться в ачивки дневника; без такого типа — обычными.
        """
        if self._diary is None:
            return
        async with self._unit() as store:
            waiting = await store.awaiting_diary()
        if not waiting:
            return
        try:
            template_id = await self._diary.achievement_template()
        except DiaryUnavailableError as error:
            logger.warning("Записи об ачивках отложены: %s", error)
            return
        for achievement in waiting:
            values = (
                None
                if template_id is None
                else {ACHIEVEMENT_SECTION_FIELD: diary_section(achievement)}
            )
            try:
                entry_id = await self._diary.create_entry(
                    achievement.unlocked_on,
                    diary_title(achievement),
                    diary_text(achievement, with_section=template_id is None),
                    template_id,
                    values,
                )
            except DiaryUnavailableError as error:
                logger.warning("Запись об ачивке отложена: %s", error)
                return
            async with self._unit() as store:
                await store.remember_entry(achievement.id_, entry_id)
