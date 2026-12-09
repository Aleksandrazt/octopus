"""
Общий сценарий CRUD с границами транзакций и курсорной пагинацией
"""

from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.schemas.cursor import Identified, PageCursor
from services.common.schemas.page import PageKey
from services.common.schemas.sorting import SortField, SortSpec

__all__ = ["CrudService", "CrudStore", "PageSlice"]


class CrudStore[EntityT, CreateT, UpdateT, FilterT](Protocol):
    """
    Операции хранения, нужные общему CRUD-сценарию
    """

    async def create(self, record: CreateT) -> EntityT:
        """
        Создаёт запись
        """
        ...

    async def get(self, record_id: UUID) -> EntityT | None:
        """
        Читает запись
        """
        ...

    async def update(self, record_id: UUID, record: UpdateT) -> EntityT | None:
        """
        Обновляет запись
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет записи и возвращает количество
        """
        ...

    async def page(
        self,
        *,
        after: PageKey[UUID] | None,
        limit: int,
        filters: FilterT | None,
        sort: SortSpec[SortField] | None,
    ) -> Sequence[EntityT]:
        """
        Читает страницу по заданным критериям
        """
        ...


@dataclass(frozen=True, slots=True)
class PageSlice[EntityT]:
    """
    Записи одной страницы и курсор продолжения
    """

    items: Sequence[EntityT]
    next_cursor: str | None


class CrudService[Session, EntityT: Identified, CreateT, UpdateT, FilterT, StoreT: CrudStore]:
    """
    Управление записями одной сущности и границами их транзакций

    Наследник добавляет прикладные правила, переопределяя нужные операции.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], StoreT],
    ) -> None:
        """
        Сохранить движок и фабрику репозиториев для открытия транзакций
        """
        self._engine = engine
        self._repository_factory = repository_factory

    @asynccontextmanager
    async def _repository(self) -> AsyncIterator[StoreT]:
        """
        Открывает репозиторий в границах транзакции
        """
        async with self._engine.transaction() as session:
            yield self._repository_factory(session)

    async def create(self, record: CreateT) -> UUID:
        """
        Сохранить запись и вернуть её UUID
        """
        async with self._repository() as repository:
            entity = await repository.create(record)
            return entity.id_

    async def get(self, record_id: UUID) -> EntityT | None:
        """
        Прочитать запись по UUID
        """
        async with self._repository() as repository:
            return await repository.get(record_id)

    async def update(self, record_id: UUID, record: UpdateT) -> bool:
        """
        Обновить запись и сообщить, существовала ли она
        """
        async with self._repository() as repository:
            return await repository.update(record_id, record) is not None

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить существующие записи и вернуть их количество
        """
        async with self._repository() as repository:
            return await repository.delete_many(record_ids)

    async def fetch_page(
        self,
        *,
        filters: FilterT | None,
        sort: SortSpec[SortField] | None,
        cursor: str | None,
        limit: int,
    ) -> PageSlice[EntityT]:
        """
        Получить страницу записей и сформировать курсор продолжения
        """
        after = PageCursor.decode(cursor, sort) if cursor else None
        async with self._repository() as repository:
            records = await repository.page(
                after=after, limit=limit + 1, filters=filters, sort=sort
            )
        items = records[:limit]
        next_cursor = PageCursor.encode(items[-1], sort) if len(records) > limit else None
        return PageSlice(items=items, next_cursor=next_cursor)
