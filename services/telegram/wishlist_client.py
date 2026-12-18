"""
Клиент покупок: список планируемых, новая покупка, её чтение и удаление
"""

from collections.abc import Mapping
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError

ITEMS_PATH: Final = "/wishlist/items"
PLANNED: Final = "planned"


class HttpWishlist(ServiceClient):
    """
    Покупки через API сервиса Wishlist
    """

    service_name = "Покупки"
    unavailable_error = SectionUnavailableError

    async def add(self, title: str, description: str | None) -> str:
        """
        Добавить покупку с обычным приоритетом и вернуть её id
        """
        payload = {"title": title} | ({"description": description} if description else {})
        response = await self._send("POST", ITEMS_PATH, json=payload)
        return response.json()["id"]

    async def planned(self, limit: int) -> list[Mapping[str, Any]]:
        """
        Планируемые покупки, сначала новые
        """
        params = {"status": PLANNED, "sort_by": "created_at", "direction": "desc", "limit": limit}
        items = (await self._send("GET", ITEMS_PATH, params=params)).json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def item(self, item_id: str) -> Mapping[str, Any] | None:
        """
        Покупка или None, если её нет
        """
        response = await self._send(
            "GET", f"{ITEMS_PATH}/{item_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()

    async def delete(self, item_id: str) -> bool:
        """
        Удалить покупку; повторное удаление сообщает, что её уже нет
        """
        response = await self._send("POST", f"{ITEMS_PATH}/bulk-delete", json=[item_id])
        return bool(response.json().get("deleted"))
