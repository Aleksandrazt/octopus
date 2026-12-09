"""
Общие операции с ORM-моделями в рамках открытой транзакции
"""

from collections.abc import Sequence
from dataclasses import dataclass

from pydantic import BaseModel
from sqlalchemy import Select, delete, inspect, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from services.common.schemas.page import PageKey
from services.common.schemas.sorting import SortField, SortSpec


@dataclass(frozen=True, slots=True)
class SortOrder:
    """
    Колонка без NULL и направление её сортировки
    """

    column: InstrumentedAttribute
    descending: bool


class Repository[EntityT, IdT, CreateT: BaseModel, UpdateT: BaseModel, FilterT: BaseModel]:
    """
    Базовый CRUD-репозиторий ORM-модели с простым первичным ключом
    """

    table: type[EntityT]

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии и определить первичный ключ модели
        """
        self._session = session
        primary_key = inspect(self.table).primary_key
        if len(primary_key) != 1:
            raise ValueError("Репозиторию нужна модель с одной колонкой первичного ключа")
        (self._primary_key,) = primary_key

    async def create(self, record: CreateT) -> EntityT:
        """
        Создать и вернуть сущность с заполненными полями базы данных
        """
        entity = self.table(**record.model_dump())
        self._session.add(entity)
        await self._session.flush()
        return entity

    async def get(self, record_id: IdT) -> EntityT | None:
        """
        Прочитать сущность по идентификатору
        """
        return await self._session.get(self.table, record_id)

    async def fetch_page(
        self,
        *,
        after: PageKey[IdT] | None = None,
        limit: int = 20,
        filters: FilterT | None = None,
        sort: SortOrder | None = None,
    ) -> list[EntityT]:
        """
        Вернуть страницу с учётом фильтров, сортировки и курсора
        """
        if limit < 1:
            raise ValueError("Размер страницы должен быть положительным")
        statement = select(self.table).limit(limit)
        if filters is not None:
            statement = self._apply_filters(statement, filters)
        if sort is None:
            statement = statement.order_by(self._primary_key)
            if after is not None:
                statement = statement.where(self._primary_key > after.id)
        else:
            statement = self._apply_sort(statement, sort, after)
        return list(await self._session.scalars(statement))

    async def page(
        self,
        *,
        after: PageKey[IdT] | None,
        limit: int,
        filters: FilterT | None,
        sort: SortSpec[SortField] | None,
    ) -> list[EntityT]:
        """
        Вернуть страницу, переведя сортировку API в колонку модели
        """
        return await self.fetch_page(
            after=after,
            limit=limit,
            filters=filters,
            sort=self.sort_order(sort) if sort is not None else None,
        )

    def sort_order(self, sort: SortSpec[SortField]) -> SortOrder:
        """
        Выбрать колонку модели и направление сортировки
        """
        return SortOrder(getattr(self.table, sort.field.attribute), sort.descending)

    def _apply_filters(self, statement: Select[EntityT], filters: FilterT) -> Select[EntityT]:
        """
        Вернуть запрос с условиями фильтрации, заданными наследником
        """
        return statement

    def _apply_sort(
        self,
        statement: Select[EntityT],
        sort: SortOrder,
        after: PageKey[IdT] | None,
    ) -> Select[EntityT]:
        """
        Отсортировать по выбранной колонке и первичному ключу, затем применить курсор
        """
        column, descending = sort.column, sort.descending
        key = self._primary_key
        if descending:
            statement = statement.order_by(column.desc(), key.desc())
        else:
            statement = statement.order_by(column.asc(), key.asc())

        if after is not None:
            if after.value is None:
                raise ValueError("Для сортированного списка нужно значение поля курсора")
            row = tuple_(column, key)
            cursor = tuple_(after.value, after.id, types=row.type.types)
            statement = statement.where(row < cursor if descending else row > cursor)
        return statement

    async def update(self, record_id: IdT, record: UpdateT) -> EntityT | None:
        """
        Обновить переданные поля и вернуть сущность, если она существует
        """
        values = record.model_dump(exclude_unset=True)
        if not values:
            return await self.get(record_id)
        statement = (
            update(self.table)
            .where(self._primary_key == record_id)
            .values(**values)
            .returning(self.table)
            .execution_options(populate_existing=True)
        )
        return (await self._session.scalars(statement)).one_or_none()

    async def delete_many(self, record_ids: Sequence[IdT]) -> int:
        """
        Удалить существующие записи и вернуть количество удалённых
        """
        if not record_ids:
            return 0
        statement = (
            delete(self.table).where(self._primary_key.in_(record_ids)).returning(self._primary_key)
        )
        return len((await self._session.scalars(statement)).all())
