"""
Порядок элементов списка: изображений работы, работ в зале и самих залов
"""

from typing import Protocol

from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncSession


class Positioned(Protocol):
    """
    Элемент списка с местом в нём
    """

    position: int


async def place[T: Positioned](
    session: AsyncSession, siblings: Select[tuple[T]], entity: T, index: int
) -> None:
    """
    Поставить элемент на место index среди соседей (или в конец) и пронумеровать всех подряд

    Соседи блокируются до конца транзакции, чтобы одновременные перестановки не
    получили одинаковые места.
    """
    ordered = list(await session.scalars(siblings.with_for_update()))
    ordered.insert(min(index, len(ordered)), entity)
    for position, sibling in enumerate(ordered):
        if sibling.position != position:
            sibling.position = position
