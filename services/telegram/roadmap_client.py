"""
Клиент планов развития: разделы для выбора, новый пункт, его текст и удаление
"""

from collections.abc import Iterator, Mapping
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import Place, SectionUnavailableError

# Часть планов, куда бот предлагает класть пункты; без неё — разделы всех частей
DEVELOPMENT_PART: Final = "Планы развития"
SECTION_GONE: Final = "Этого раздела планов больше нет: выбери другой"


class HttpRoadmap(ServiceClient):
    """
    Планы развития через API сервиса Roadmap
    """

    service_name = "Планы развития"
    unavailable_error = SectionUnavailableError

    async def places(self) -> list[Place]:
        """
        Разделы части «Планы развития», а если её нет — разделы всех частей
        """
        parts = await self._parts()
        chosen = [part for part in parts if part.get("title") == DEVELOPMENT_PART] or parts
        return [
            Place(str(section["id_"]), section["title"])
            for part in chosen
            for section in part.get("sections") or []
        ]

    async def add(self, section_id: str, text: str) -> str:
        """
        Добавить пункт в конец раздела и вернуть его id; удалённый раздел — понятный отказ
        """
        response = await self._send(
            "POST",
            "/roadmap/items",
            json={"section_id": section_id, "text": text},
            expected=(HTTPStatus.UNPROCESSABLE_ENTITY,),
        )
        if response.status_code == HTTPStatus.UNPROCESSABLE_ENTITY:
            raise SectionUnavailableError(SECTION_GONE)
        return response.json()["id"]

    async def item_text(self, item_id: str) -> str | None:
        """
        Текст пункта или None, если его нет
        """
        return next(
            (item["text"] for item in self._items(await self._parts()) if item["id_"] == item_id),
            None,
        )

    async def delete(self, item_id: str) -> bool:
        """
        Удалить пункт; False, если его нет
        """
        response = await self._send(
            "DELETE", f"/roadmap/items/{item_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def _parts(self) -> list[Mapping[str, Any]]:
        """
        Части планов; непонятный ответ — ошибка раздела
        """
        parts = (await self._send("GET", "/roadmap")).json().get("parts")
        if not isinstance(parts, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return parts

    @staticmethod
    def _items(parts: list[Mapping[str, Any]]) -> Iterator[Mapping[str, Any]]:
        """
        Все пункты всех разделов
        """
        for part in parts:
            for section in part.get("sections") or []:
                yield from section.get("items") or []
