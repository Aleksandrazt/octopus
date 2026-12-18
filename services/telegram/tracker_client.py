"""
Клиент трекера: позиции в процессе, карточка, новая позиция, кадры и файлы
"""

from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Any, Final

import httpx

from services.common.service_client import ServiceClient
from services.telegram.contracts import Download, SectionUnavailableError

IN_PROGRESS: Final = "in_progress"
PAGE_LIMIT: Final = 100
DEFAULT_IMAGE_TYPE: Final = "image/jpeg"
DEFAULT_MEDIA_TYPE: Final = "application/octet-stream"
# Чтение большого файла с диска трекера: ждём кусок, а не весь файл
MEDIA_READ_SECONDS: Final = 60


class HttpTracker(ServiceClient):
    """
    Трекер через API сервиса Tracker
    """

    service_name = "Трекер"
    unavailable_error = SectionUnavailableError

    async def in_progress(self) -> list[Mapping[str, Any]]:
        """
        Позиции в процессе, сначала недавно изменённые
        """
        response = await self._send(
            "GET",
            "/tracker/items",
            params={
                "status": IN_PROGRESS,
                "sort_by": "updated_at",
                "direction": "desc",
                "limit": PAGE_LIMIT,
            },
        )
        items = response.json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def item(self, item_id: str) -> Mapping[str, Any] | None:
        """
        Позиция с кадрами, файлами и цитатами
        """
        response = await self._send(
            "GET", f"/tracker/items/{item_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()

    async def set_progress(self, item_id: str, progress: int) -> bool:
        """
        Записать прогресс числом, а не прибавкой: повторное нажатие ничего не сдвинет
        """
        response = await self._send(
            "PATCH",
            f"/tracker/items/{item_id}",
            json={"progress": progress},
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def add(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить позицию и вернуть её id
        """
        response = await self._send("POST", "/tracker/items", json=dict(fields))
        return response.json()["id"]

    async def delete(self, item_id: str) -> bool:
        """
        Удалить позицию; повторное удаление сообщает, что её уже нет
        """
        response = await self._send("POST", "/tracker/items/bulk-delete", json=[item_id])
        return bool(response.json().get("deleted"))

    async def image(self, image_id: str) -> tuple[bytes, str]:
        """
        Содержимое кадра и его тип
        """
        response = await self._send("GET", f"/tracker/images/{image_id}/content")
        return response.content, response.headers.get("content-type", DEFAULT_IMAGE_TYPE)

    @asynccontextmanager
    async def media(self, media_id: str, stream: bool) -> AsyncIterator[Download]:
        """
        Поток файла позиции; для видео — версия, которую играет браузер и телефон
        """
        tail = "stream" if stream else "content"
        url = f"{self._base_url}/tracker/media/{media_id}/{tail}"
        timeout = httpx.Timeout(MEDIA_READ_SECONDS)
        try:
            async with self._http.stream("GET", url, timeout=timeout) as response:
                if response.is_error:
                    raise SectionUnavailableError(
                        f"{self.service_name} не отдал файл: статус {response.status_code}"
                    )
                content_type = response.headers.get("content-type", DEFAULT_MEDIA_TYPE)
                yield Download(content_type.split(";")[0].strip(), response.aiter_bytes())
        except httpx.RequestError:
            raise SectionUnavailableError(f"{self.service_name} недоступен") from None
