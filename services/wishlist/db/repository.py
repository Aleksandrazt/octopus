"""
Операции с планируемыми покупками в PostgreSQL
"""

from typing import override
from uuid import UUID

from sqlalchemy import Select

from services.common.db.repository import Repository
from services.wishlist.models.item import WishlistItem
from services.wishlist.schema.item import CreateWish, UpdateWish, WishFilter


class WishRepository(Repository[WishlistItem, UUID, CreateWish, UpdateWish, WishFilter]):
    """
    Репозиторий планируемых покупок
    """

    table = WishlistItem

    @override
    def _apply_filters(
        self, statement: Select[WishlistItem], filters: WishFilter
    ) -> Select[WishlistItem]:
        """
        Добавить фильтры по статусам, приоритетам и категории
        """
        if filters.status:
            statement = statement.where(self.table.status.in_(filters.status))
        if filters.priority:
            statement = statement.where(self.table.priority.in_(filters.priority))
        if filters.category is not None:
            statement = statement.where(self.table.category == filters.category)
        return statement
