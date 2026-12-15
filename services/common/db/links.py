"""
Ссылки записей на объекты другого сервиса: запись дневника, заготовку публикации
"""

from collections.abc import Collection
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute


@dataclass(frozen=True, slots=True)
class ExternalLinks:
    """
    Колонка с UUID объекта другого сервиса; изменение ссылки не трогает время изменения
    """

    session: AsyncSession
    key: InstrumentedAttribute
    column: InstrumentedAttribute
    updated_at: InstrumentedAttribute

    async def set(self, record_id: UUID, target_id: UUID | None) -> None:
        """
        Запомнить или убрать ссылку записи
        """
        await self.session.execute(
            update(self.key.class_)
            .where(self.key == record_id)
            .values({self.column: target_id, self.updated_at: self.updated_at})
        )

    async def linked(self) -> list[UUID]:
        """
        Объекты, на которые ссылаются записи
        """
        return list(await self.session.scalars(select(self.column).where(self.column.is_not(None))))

    async def forget(self, target_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки на указанные объекты и вернуть число изменённых записей
        """
        if not target_ids:
            return 0
        result = await self.session.execute(
            update(self.key.class_)
            .where(self.column.in_(target_ids))
            .values({self.column: None, self.updated_at: self.updated_at})
        )
        return result.rowcount
