"""
Порядок элементов в списке владельца: место нового элемента и перестановка без пропусков
"""

from typing import Any, ClassVar, Final, Protocol

from pydantic import BaseModel
from sqlalchemy import Select, func, inspect, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

__all__ = [
    "POSITION",
    "Positioned",
    "PositionedMixin",
    "next_position",
    "place",
    "split_position",
]

POSITION: Final = "position"


class Positioned(Protocol):
    """
    Элемент списка с местом в нём
    """

    position: int


async def next_position(session: AsyncSession, last: Select[tuple[int | None]]) -> int:
    """
    Место после наибольшего из выбранных; в пустом списке — первое место
    """
    current = await session.scalar(last)
    return 0 if current is None else current + 1


async def place[T: Positioned](
    session: AsyncSession, siblings: Select[tuple[T]], entity: T, index: int
) -> None:
    """
    Поставить элемент на место index среди соседей (или в конец) и пронумеровать всех подряд

    Соседи блокируются до конца транзакции, чтобы одновременные перестановки не
    получили одинаковые места. Сам элемент может входить в выборку соседей: в одной
    сессии это тот же объект, и он ставится на новое место один раз.
    """
    ordered = [
        sibling
        for sibling in await session.scalars(siblings.with_for_update())
        if sibling is not entity
    ]
    ordered.insert(min(index, len(ordered)), entity)
    for position, sibling in enumerate(ordered):
        if sibling.position != position:
            sibling.position = position


def split_position(record: BaseModel) -> tuple[dict[str, Any], int | None]:
    """
    Отделить новое место элемента от остальных переданных полей изменения
    """
    values = record.model_dump(exclude_unset=True)
    return values, values.pop(POSITION, None)


class PositionedMixin:
    """
    Порядок элементов списка владельца для репозитория ORM-модели с колонкой position

    Наследник задаёт table — модель элемента, owner — имя колонки владельца в ней и
    owner_key — первичный ключ таблицы владельца. Строка владельца блокируется перед
    добавлением и перестановкой: операции над одним списком идут по очереди и не
    блокируют друг друга взаимно. Модель элемента должна иметь created_at: по нему
    упорядочиваются элементы с одинаковым местом.
    """

    table: Any
    owner: ClassVar[str]
    owner_key: ClassVar[InstrumentedAttribute[Any]]
    _session: AsyncSession

    def _owner_column(self) -> InstrumentedAttribute[Any]:
        """
        Колонка владельца в таблице элементов
        """
        return getattr(self.table, self.owner)

    async def lock_owner(self, owner_id: object) -> bool:
        """
        Заблокировать строку владельца до конца транзакции и сообщить, есть ли он
        """
        # Атрибут ORM — дескриптор: через экземпляр он читал бы значение, а не колонку
        key = type(self).owner_key
        statement = select(key).where(key == owner_id).with_for_update()
        return await self._session.scalar(statement) is not None

    async def next_position(self, owner_id: object) -> int:
        """
        Место для нового элемента в конце списка владельца
        """
        last = select(func.max(self.table.position)).where(self._owner_column() == owner_id)
        return await next_position(self._session, last)

    def _siblings(self, owner_id: object) -> Select[tuple[Any]]:
        """
        Элементы списка владельца по порядку
        """
        return (
            select(self.table)
            .where(self._owner_column() == owner_id)
            .order_by(self.table.position, self.table.created_at)
        )

    async def _place(self, entity: Positioned, index: int) -> None:
        """
        Поставить элемент на место index в списке его владельца
        """
        await place(self._session, self._siblings(getattr(entity, self.owner)), entity, index)

    async def update_placed(self, record_id: object, record: BaseModel) -> Any | None:
        """
        Изменить поля элемента; переданная position ставит его на это место среди соседей

        Сначала блокируется владелец, как при добавлении элемента, затем сам элемент.
        Повтор той же перестановки даёт тот же порядок.
        """
        (key,) = inspect(self.table).primary_key
        owner_id = await self._session.scalar(select(self._owner_column()).where(key == record_id))
        if owner_id is None or not await self.lock_owner(owner_id):
            return None
        entity = await self._session.get(self.table, record_id, with_for_update=True)
        if entity is None:
            return None
        values, index = split_position(record)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            await self._place(entity, index)
        await self._session.flush()
        return entity
