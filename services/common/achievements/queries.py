"""
Запросы метрик ачивок: одно целое число по данным сервиса
"""

from collections.abc import Mapping
from datetime import date

from sqlalchemy import ColumnElement, FromClause, Integer, Select, cast, distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

type MetricQuery = Select[tuple[int]]
type MetricQueries = Mapping[str, MetricQuery]


def count_rows(table: type | FromClause, *conditions: ColumnElement[bool]) -> MetricQuery:
    """
    Число строк таблицы, подходящих под условия
    """
    return select(func.count()).select_from(table).where(*conditions)


def count_distinct(column: InstrumentedAttribute, *conditions: ColumnElement[bool]) -> MetricQuery:
    """
    Число разных непустых значений колонки среди строк, подходящих под условия
    """
    return select(func.count(distinct(column))).where(column.is_not(None), *conditions)


def longest_streak(
    day: InstrumentedAttribute[date], *conditions: ColumnElement[bool]
) -> MetricQuery:
    """
    Самая длинная серия дней подряд, в которые есть подходящие строки

    Дни идут подряд, если разность дня и его номера по порядку у них одна: так серия
    становится группой, а самая большая группа — ответом.
    """
    days = select(day.label("day")).where(*conditions).distinct().subquery()
    rank = cast(func.row_number().over(order_by=days.c.day), Integer)
    islands = select((days.c.day - rank).label("island")).subquery()
    sizes = (
        select(func.count().label("size"))
        .select_from(islands)
        .group_by(islands.c.island)
        .subquery()
    )
    return select(func.coalesce(func.max(sizes.c.size), 0))


class MetricReader:
    """
    Считает метрики ачивок в открытой транзакции
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать подсчёт к сессии
        """
        self._session = session

    async def values(self, queries: MetricQueries) -> dict[str, int]:
        """
        Значение каждой метрики; пустой результат считается нулём
        """
        return {
            name: int(await self._session.scalar(query) or 0) for name, query in queries.items()
        }
