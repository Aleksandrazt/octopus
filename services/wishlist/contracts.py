"""
Контракты хранения, нужные сценариям Wishlist
"""

from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.wishlist.enums import WishPriority, WishStatus
from services.wishlist.schema.item import CreateWish, UpdateWish, WishFilter


class WishData(Protocol):
    """
    Поля покупки независимо от способа хранения
    """

    id_: UUID
    title: str
    description: str | None
    url: str | None
    price: Decimal | None
    currency: str | None
    category: str | None
    priority: WishPriority
    status: WishStatus
    target_date: date | None
    purchased_at: date | None
    created_at: datetime
    updated_at: datetime


class Wishes(CrudStore[WishData, CreateWish, UpdateWish, WishFilter], Protocol):
    """
    Операции хранения покупок
    """

    async def categories(self) -> Sequence[tuple[str, int]]:
        """
        Возвращает категории и число покупок в каждой
        """
        ...

    async def totals(self, filters: WishFilter) -> Sequence[tuple[str, Decimal, int]]:
        """
        Возвращает сумму цен и число покупок с ценой по валютам
        """
        ...
