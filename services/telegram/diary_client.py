"""
Клиент дневника: последние записи, новая запись с фото, её чтение и удаление
"""

from collections.abc import Mapping
from datetime import date
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError
from services.telegram.files import upload_name

ENTRIES_PATH: Final = "/diary/entries"
UPLOAD_SECONDS: Final = 60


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
        payload = {"entry_date": day.isoformat()} | ({"text": text} if text else {})
        response = await self._send("POST", ENTRIES_PATH, json=payload)
        return response.json()["id"]

    async def recent(self, limit: int) -> list[Mapping[str, Any]]:
        """
        Последние записи, сначала новые
        """
        items = (await self._send("GET", ENTRIES_PATH, params={"limit": limit})).json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def add_photo(
        self, entry_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Прикрепить фото или видео; такой же файл за день дневник не дублирует. False, если
        записи нет
        """
        response = await self._send(
            "POST",
            f"{ENTRIES_PATH}/{entry_id}/photos",
            files={"file": (upload_name(content_type), content, content_type)},
            data={"caption": caption} if caption else {},
            timeout=UPLOAD_SECONDS,
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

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
