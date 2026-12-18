"""
Клиент покупок: список планируемых, новая покупка, её чтение и удаление
"""

from typing import Final

from services.telegram.models import PURCHASE, PURCHASES, Purchase
from services.telegram.section_client import SectionClient

ITEMS_PATH: Final = "/wishlist/items"
PLANNED: Final = "planned"


class HttpWishlist(SectionClient):
    """
    Покупки через API сервиса Wishlist
    """

    service_name = "Покупки"

    async def add(self, title: str, description: str | None) -> str:
        """
        Добавить покупку с обычным приоритетом и вернуть её id
        """
        payload = {"title": title} | ({"description": description} if description else {})
        return await self._created(ITEMS_PATH, json=payload)

    async def planned(self, limit: int) -> list[Purchase]:
        """
        Планируемые покупки, сначала новые
        """
        params = {"status": PLANNED, "sort_by": "created_at", "direction": "desc", "limit": limit}
        return await self._items(PURCHASES, ITEMS_PATH, params)

    async def item(self, item_id: str) -> Purchase | None:
        """
        Покупка или None, если её нет
        """
        return await self._found(PURCHASE, f"{ITEMS_PATH}/{item_id}")

    async def delete(self, item_id: str) -> bool:
        """
        Удалить покупку; повторное удаление сообщает, что её уже нет
        """
        return await self._bulk_delete(ITEMS_PATH, item_id)
