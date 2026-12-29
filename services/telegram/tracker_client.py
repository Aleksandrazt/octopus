"""
Клиент трекера: позиции в процессе, карточка, новая позиция, кадры и файлы
"""

from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from typing import Any, Final

import httpx

from services.telegram.contracts import Download, SectionUnavailableError
from services.telegram.files import upload_name
from services.telegram.models import TRACKER_ITEM, TRACKER_ITEMS, TrackerItem
from services.telegram.section_client import SectionClient

ITEMS_PATH: Final = "/tracker/items"
IN_PROGRESS: Final = "in_progress"
PAGE_LIMIT: Final = 100
DEFAULT_IMAGE_TYPE: Final = "image/jpeg"
DEFAULT_MEDIA_TYPE: Final = "application/octet-stream"
# Чтение большого файла с диска трекера: ждём кусок, а не весь файл
MEDIA_READ_SECONDS: Final = 60
UPLOAD_SECONDS: Final = 60


class HttpTracker(SectionClient):
    """
    Трекер через API сервиса Tracker
    """

    service_name = "Трекер"

    async def in_progress(self) -> list[TrackerItem]:
        """
        Позиции в процессе, сначала недавно изменённые
        """
        params = {
            "status": IN_PROGRESS,
            "sort_by": "updated_at",
            "direction": "desc",
            "limit": PAGE_LIMIT,
        }
        return await self._items(TRACKER_ITEMS, ITEMS_PATH, params)

    async def item(self, item_id: str) -> TrackerItem | None:
        """
        Позиция с кадрами, файлами и цитатами
        """
        return await self._found(TRACKER_ITEM, f"{ITEMS_PATH}/{item_id}")

    async def set_progress(self, item_id: str, progress: int) -> bool:
        """
        Записать прогресс числом, а не прибавкой: повторное нажатие ничего не сдвинет
        """
        return await self._exists_after(
            "PATCH", f"{ITEMS_PATH}/{item_id}", json={"progress": progress}
        )

    async def mark_listened(self, media_id: str) -> bool:
        """
        Отметить файл последним прослушанным; False, если файла нет
        """
        return await self._exists_after("POST", f"/tracker/media/{media_id}/listened")

    async def add(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить позицию и вернуть её id
        """
        return await self._created(ITEMS_PATH, json=dict(fields))

    async def update(self, item_id: str, fields: Mapping[str, Any]) -> bool:
        """
        Изменить поля позиции; False, если позиции нет
        """
        return await self._exists_after("PATCH", f"{ITEMS_PATH}/{item_id}", json=dict(fields))

    async def add_quote(self, item_id: str, text: str) -> bool:
        """
        Добавить цитату в конец позиции; False, если позиции нет
        """
        return await self._exists_after(
            "POST", f"{ITEMS_PATH}/{item_id}/quotes", json={"text": text}
        )

    async def add_image(
        self, item_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Прикрепить кадр; такой же кадр трекер не дублирует. False, если позиции нет
        """
        return await self._exists_after(
            "POST",
            f"{ITEMS_PATH}/{item_id}/images",
            files={"file": (upload_name(content_type), content, content_type)},
            data={"caption": caption} if caption else {},
            timeout=UPLOAD_SECONDS,
        )

    async def delete(self, item_id: str) -> bool:
        """
        Удалить позицию; повторное удаление сообщает, что её уже нет
        """
        return await self._bulk_delete(ITEMS_PATH, item_id)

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
