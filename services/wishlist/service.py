"""
Сценарии управления планируемыми покупками
"""

from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import override
from uuid import UUID

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.wishlist.contracts import WishData, Wishes
from services.wishlist.purchase_policy import with_purchase_date
from services.wishlist.schema.item import CreateWish, UpdateWish, WishFilter


class WishService[Session](
    CrudService[Session, WishData, CreateWish, UpdateWish, WishFilter, Wishes]
):
    """
    Управление покупками с согласованием даты приобретения
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], Wishes],
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев и источник текущей даты
        """
        super().__init__(engine, repository_factory)
        self._today = today

    @override
    async def create(self, record: CreateWish) -> UUID:
        """
        Сохранить покупку с датой приобретения по её статусу
        """
        return await super().create(with_purchase_date(record, self._today()))

    @override
    async def update(self, record_id: UUID, record: UpdateWish) -> bool:
        """
        Обновить покупку с датой приобретения по новому статусу
        """
        return await super().update(record_id, with_purchase_date(record, self._today()))

    async def categories(self) -> list[tuple[str, int]]:
        """
        Вернуть категории покупок с числом покупок
        """
        async with self._repository() as repository:
            return list(await repository.categories())

    async def totals(self, filters: WishFilter) -> list[tuple[str, Decimal, int]]:
        """
        Вернуть суммы цен отобранных покупок по валютам
        """
        async with self._repository() as repository:
            return list(await repository.totals(filters))
