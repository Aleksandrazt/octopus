"""
Операции с ачивками в PostgreSQL
"""

from collections.abc import Collection, Sequence
from datetime import date
from uuid import UUID

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.achievements.contracts import SourceAchievement
from services.achievements.models.achievement import AchievementRecord
from services.achievements.unlock_policy import unlock_day

# Поля, которые раздел может поменять у своей ачивки
_CATALOG_FIELDS = ("title", "description", "icon", "goal", "progress")


class AchievementRepository:
    """
    Репозиторий ачивок разделов
    """

    table = AchievementRecord

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии
        """
        self._session = session

    async def save_progress(
        self, source: str, items: Sequence[SourceAchievement], today: date
    ) -> None:
        """
        Вставить новые ачивки раздела и обновить изменившиеся одним запросом

        Первый день получения не перезаписывается: открытая ачивка остаётся открытой.
        Повторный опрос без изменений строки не трогает.
        """
        if not items:
            return
        rows = [
            {
                "source": source,
                "code": item.code,
                "title": item.title,
                "description": item.description,
                "icon": item.icon,
                "goal": item.goal,
                "progress": item.progress,
                "unlocked_on": unlock_day(item, today),
            }
            for item in items
        ]
        statement = insert(self.table).values(rows)
        table, incoming = self.table.__table__.c, statement.excluded
        unlocked_on = func.coalesce(table.unlocked_on, incoming.unlocked_on)
        changed = or_(
            *(table[name] != incoming[name] for name in _CATALOG_FIELDS),
            table.unlocked_on.is_(None) & incoming.unlocked_on.is_not(None),
        )
        await self._session.execute(
            statement.on_conflict_do_update(
                index_elements=[table.source, table.code],
                set_={
                    **{name: incoming[name] for name in _CATALOG_FIELDS},
                    "unlocked_on": unlocked_on,
                    "updated_at": func.now(),
                },
                where=changed,
            )
        )

    async def forget_locked(self, source: str, keep: Collection[str]) -> None:
        """
        Удалить закрытые ачивки раздела, которых нет среди keep
        """
        await self._session.execute(
            delete(self.table).where(
                self.table.source == source,
                self.table.unlocked_on.is_(None),
                self.table.code.not_in(keep),
            )
        )

    async def unlocked_ids(self) -> set[UUID]:
        """
        Идентификаторы открытых ачивок
        """
        statement = select(self.table.id_).where(self.table.unlocked_on.is_not(None))
        return set(await self._session.scalars(statement))

    async def board(self, sources: Collection[str]) -> Sequence[AchievementRecord]:
        """
        Открытые ачивки, новые первыми, затем закрытые ачивки подключённых разделов
        """
        statement = (
            select(self.table)
            .where(or_(self.table.unlocked_on.is_not(None), self.table.source.in_(sources)))
            .order_by(
                self.table.unlocked_on.desc().nulls_last(),
                self.table.source,
                self.table.created_at,
                self.table.code,
            )
        )
        return list(await self._session.scalars(statement))

    async def awaiting_diary(self) -> Sequence[AchievementRecord]:
        """
        Открытые ачивки без записи в дневнике, старые первыми
        """
        statement = (
            select(self.table)
            .where(self.table.unlocked_on.is_not(None), self.table.diary_entry_id.is_(None))
            .order_by(self.table.unlocked_on, self.table.source, self.table.code)
        )
        return list(await self._session.scalars(statement))

    async def remember_entry(self, achievement_id: UUID, entry_id: UUID) -> None:
        """
        Запомнить запись дневника о получении ачивки
        """
        await self._session.execute(
            update(self.table)
            .where(self.table.id_ == achievement_id)
            .values(diary_entry_id=entry_id)
        )
