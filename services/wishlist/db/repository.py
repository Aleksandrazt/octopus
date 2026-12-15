"""
Операции с планируемыми покупками в PostgreSQL
"""

from decimal import Decimal
from typing import override
from uuid import UUID

from sqlalchemy import Select, func, select

from services.common.db.repository import Repository
from services.common.db.search import contains_text
from services.wishlist.models.item import WishlistItem
from services.wishlist.schema.item import CreateWish, UpdateWish, WishFilter


class WishRepository(Repository[WishlistItem, UUID, CreateWish, UpdateWish, WishFilter]):
    """
    Репозиторий планируемых покупок
    """

    table = WishlistItem

    async def categories(self) -> list[tuple[str, int]]:
        """
        Посчитать покупки в каждой категории; покупки без категории не учитываются
        """
        statement = (
            select(self.table.category, func.count())
            .where(self.table.category.is_not(None))
            .group_by(self.table.category)
            .order_by(self.table.category)
        )
        return [(name, count) for name, count in await self._session.execute(statement)]

    async def totals(self, filters: WishFilter) -> list[tuple[str, Decimal, int]]:
        """
        Сложить цены отобранных покупок по валютам; покупки без цены не учитываются
        """
        statement = (
            select(self.table.currency, func.sum(self.table.price), func.count())
            .where(self.table.price.is_not(None))
            .group_by(self.table.currency)
            .order_by(self.table.currency)
        )
        statement = self._apply_filters(statement, filters)
        return [
            (currency, total, count)
            for currency, total, count in await self._session.execute(statement)
        ]

    @override
    def _apply_filters(
        self, statement: Select[WishlistItem], filters: WishFilter
    ) -> Select[WishlistItem]:
        """
        Добавить фильтры по статусам, приоритетам, категории и тексту
        """
        if filters.status:
            statement = statement.where(self.table.status.in_(filters.status))
        if filters.priority:
            statement = statement.where(self.table.priority.in_(filters.priority))
        if filters.category is not None:
            statement = statement.where(self.table.category == filters.category)
        if filters.search is not None:
            columns = (
                self.table.title,
                self.table.description,
                self.table.url,
                self.table.category,
            )
            statement = statement.where(contains_text(columns, filters.search))
        return statement
