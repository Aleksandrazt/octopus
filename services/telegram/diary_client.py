"""
Клиент дневника: новая запись за день, её чтение и удаление
"""

from collections.abc import Mapping
from datetime import date
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError

ENTRIES_PATH: Final = "/diary/entries"


class HttpDiary(ServiceClient):
    """
    Дневник через API сервиса Diary
    """

    service_name = "Дневник"
    unavailable_error = SectionUnavailableError

    async def add(self, day: date, text: str) -> str:
        """
        Добавить обычную запись за день и вернуть её id
        """
        payload = {"entry_date": day.isoformat(), "text": text}
        response = await self._send("POST", ENTRIES_PATH, json=payload)
        return response.json()["id"]

    async def entry(self, entry_id: str) -> Mapping[str, Any] | None:
        """
        Запись или None, если её нет
        """
        response = await self._send(
            "GET", f"{ENTRIES_PATH}/{entry_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()

    async def delete(self, entry_id: str) -> bool:
        """
        Удалить запись; повторное удаление сообщает, что её уже нет
        """
        response = await self._send("POST", f"{ENTRIES_PATH}/bulk-delete", json=[entry_id])
        return bool(response.json().get("deleted"))
