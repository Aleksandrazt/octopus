"""
Клиент личного музея: работа дня, случайная работа, новая работа с изображениями и залы
"""

from collections.abc import Mapping
from datetime import date
from typing import Any, Final

from services.telegram.contracts import Place
from services.telegram.files import upload_name
from services.telegram.models import ARTWORK, PICKED_ARTWORK, TITLED_LIST, Artwork
from services.telegram.section_client import SectionClient

WORKS_PATH: Final = "/museum/works"
HALLS_PATH: Final = "/museum/halls"
DEFAULT_IMAGE_TYPE: Final = "image/jpeg"
UPLOAD_SECONDS: Final = 60


class HttpMuseum(SectionClient):
    """
    Личный музей через API сервиса Museum
    """

    service_name = "Музей"

    async def daily(self, day: date) -> Artwork | None:
        """
        Работа дня по календарю пользователя
        """
        return await self._picked(f"{WORKS_PATH}/daily", {"day": day.isoformat()})

    async def random(self, exclude: str | None) -> Artwork | None:
        """
        Случайная работа, по возможности не та, что уже показана
        """
        return await self._picked(f"{WORKS_PATH}/random", {"exclude": exclude} if exclude else {})

    async def work(self, work_id: str) -> Artwork | None:
        """
        Работа или None, если её нет
        """
        return await self._found(ARTWORK, f"{WORKS_PATH}/{work_id}")

    async def create(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить работу и вернуть её id
        """
        return await self._created(WORKS_PATH, json=dict(fields))

    async def add_image(self, work_id: str, content: bytes, content_type: str) -> bool:
        """
        Добавить изображение в конец работы; первое становится обложкой. False, если
        работы нет
        """
        return await self._exists_after(
            "POST",
            f"{WORKS_PATH}/{work_id}/images",
            files={"file": (upload_name(content_type), content, content_type)},
            timeout=UPLOAD_SECONDS,
        )

    async def image(self, image_id: str) -> tuple[bytes, str]:
        """
        Содержимое изображения и его тип
        """
        response = await self._send("GET", f"/museum/images/{image_id}/content")
        return response.content, response.headers.get("content-type", DEFAULT_IMAGE_TYPE)

    async def halls(self) -> list[Place]:
        """
        Залы по порядку
        """
        halls = self._parsed(TITLED_LIST, await self._send("GET", HALLS_PATH))
        return [Place(hall["id_"], hall["title"]) for hall in halls]

    async def hang(self, hall_id: str, work_id: str) -> bool:
        """
        Повесить работу в конец зала; повтор ничего не меняет. False, если зала или
        работы нет
        """
        return await self._exists_after(
            "POST", f"{HALLS_PATH}/{hall_id}/works", json={"work_id": work_id}
        )

    async def delete(self, work_id: str) -> bool:
        """
        Удалить работу; повторное удаление сообщает, что её уже нет
        """
        return await self._bulk_delete(WORKS_PATH, work_id)

    async def _picked(self, path: str, params: Mapping[str, Any]) -> Artwork | None:
        """
        Выбранная музеем работа или None, если работ с изображениями нет
        """
        response = await self._send("GET", path, params=dict(params))
        return self._parsed(PICKED_ARTWORK, response).get("work")
