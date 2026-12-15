"""
Адаптер HTTP API сервиса Diary
"""

from collections.abc import Sequence
from datetime import date
from http import HTTPStatus
from pathlib import Path
from typing import Final
from uuid import UUID

import httpx

ENTRIES_PATH: Final = "/diary/entries"


class DiaryUnavailableError(Exception):
    """
    Diary недоступен или отклонил запрос; запись повторится позже
    """


class DiaryEntryGoneError(LookupError):
    """
    Запись дневника, к которой прикреплялись изображения, удалена
    """


class HttpDiary:
    """
    Создаёт записи дневника и прикрепляет к ним изображения
    """

    def __init__(self, http: httpx.AsyncClient, base_url: str) -> None:
        """
        Запомнить HTTP-клиент и адрес сервиса Diary
        """
        self._http = http
        self._base_url = base_url.rstrip("/")

    async def create_entry(self, entry_date: date, title: str, text: str) -> UUID:
        """
        Создать обычную запись за дату и вернуть её UUID
        """
        response = await self._send(
            "POST",
            ENTRIES_PATH,
            json={"entry_date": entry_date.isoformat(), "title": title, "text": text},
        )
        return UUID(response.json()["id"])

    async def existing_entries(self, entry_ids: Sequence[UUID]) -> set[UUID]:
        """
        Вернуть те из записей, которые ещё есть в дневнике
        """
        response = await self._send(
            "POST", f"{ENTRIES_PATH}/existing", json=[str(entry_id) for entry_id in entry_ids]
        )
        return {UUID(entry_id) for entry_id in response.json()}

    async def add_photo(
        self, entry_id: UUID, path: Path, content_type: str, caption: str | None
    ) -> None:
        """
        Прикрепить изображение к записи; такой же файл в этом дне Diary не дублирует
        """
        with path.open("rb") as file:
            response = await self._send(
                "POST",
                f"{ENTRIES_PATH}/{entry_id}/photos",
                files={"file": (path.name, file, content_type)},
                data={"caption": caption} if caption else None,
                missing_entry=True,
            )
        if response.status_code == HTTPStatus.NOT_FOUND:
            raise DiaryEntryGoneError(entry_id)

    async def _send(
        self, method: str, path: str, *, missing_entry: bool = False, **kwargs
    ) -> httpx.Response:
        """
        Выполнить запрос и перевести сбои связи и ответы с ошибкой в ошибки адаптера
        """
        try:
            response = await self._http.request(method, f"{self._base_url}{path}", **kwargs)
        except httpx.RequestError:
            # Текст ошибки httpx содержит адрес, причину в сообщение не переносим
            raise DiaryUnavailableError("Diary недоступен") from None
        if missing_entry and response.status_code == HTTPStatus.NOT_FOUND:
            return response
        if response.is_error:
            raise DiaryUnavailableError(f"Diary ответил статусом {response.status_code}")
        return response
