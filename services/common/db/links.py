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

    Таблица без времени изменения передаёт updated_at=None.
    """

    session: AsyncSession
    key: InstrumentedAttribute
    column: InstrumentedAttribute
    updated_at: InstrumentedAttribute | None

    def _values(self, target_id: UUID | None) -> dict[InstrumentedAttribute, object]:
        """
        Новое значение ссылки и прежнее время изменения, если оно есть у таблицы
        """
        kept = {} if self.updated_at is None else {self.updated_at: self.updated_at}
        return {self.column: target_id, **kept}

    async def set(self, record_id: UUID, target_id: UUID | None) -> None:
        """
        Запомнить или убрать ссылку записи
        """
        await self.session.execute(
            update(self.key.class_).where(self.key == record_id).values(self._values(target_id))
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
            update(self.key.class_).where(self.column.in_(target_ids)).values(self._values(None))
        )
        return result.rowcount
