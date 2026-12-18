"""
Клиент личного музея: работа дня, случайная работа, новая работа с изображениями и залы
"""

from collections.abc import Mapping
from datetime import date
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import Place, SectionUnavailableError
from services.telegram.files import upload_name

WORKS_PATH: Final = "/museum/works"
HALLS_PATH: Final = "/museum/halls"
DEFAULT_IMAGE_TYPE: Final = "image/jpeg"
UPLOAD_SECONDS: Final = 60


class HttpMuseum(ServiceClient):
    """
    Личный музей через API сервиса Museum
    """

    service_name = "Музей"
    unavailable_error = SectionUnavailableError

    async def daily(self, day: date) -> Mapping[str, Any] | None:
        """
        Работа дня по календарю пользователя
        """
        return await self._picked(f"{WORKS_PATH}/daily", {"day": day.isoformat()})

    async def random(self, exclude: str | None) -> Mapping[str, Any] | None:
        """
        Случайная работа, по возможности не та, что уже показана
        """
        return await self._picked(f"{WORKS_PATH}/random", {"exclude": exclude} if exclude else {})

    async def work(self, work_id: str) -> Mapping[str, Any] | None:
        """
        Работа или None, если её нет
        """
        response = await self._send(
            "GET", f"{WORKS_PATH}/{work_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()

    async def create(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить работу и вернуть её id
        """
        return (await self._send("POST", WORKS_PATH, json=dict(fields))).json()["id"]

    async def add_image(self, work_id: str, content: bytes, content_type: str) -> bool:
        """
        Добавить изображение в конец работы; первое становится обложкой. False, если
        работы нет
        """
        response = await self._send(
            "POST",
            f"{WORKS_PATH}/{work_id}/images",
            files={"file": (upload_name(content_type), content, content_type)},
            timeout=UPLOAD_SECONDS,
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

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
        halls = (await self._send("GET", HALLS_PATH)).json()
        if not isinstance(halls, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return [Place(str(hall["id_"]), hall["title"]) for hall in halls]

    async def hang(self, hall_id: str, work_id: str) -> bool:
        """
        Повесить работу в конец зала; повтор ничего не меняет. False, если зала или
        работы нет
        """
        response = await self._send(
            "POST",
            f"{HALLS_PATH}/{hall_id}/works",
            json={"work_id": work_id},
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def delete(self, work_id: str) -> bool:
        """
        Удалить работу; повторное удаление сообщает, что её уже нет
        """
        response = await self._send("POST", f"{WORKS_PATH}/bulk-delete", json=[work_id])
        return bool(response.json().get("deleted"))

    async def _picked(self, path: str, params: Mapping[str, str]) -> Mapping[str, Any] | None:
        """
        Выбранная музеем работа или None, если работ с изображениями нет
        """
        body = (await self._send("GET", path, params=dict(params))).json()
        if not isinstance(body, dict):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return body.get("work")
