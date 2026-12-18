"""
Клиент командного центра: сервисы для выбора, новый пункт плана или баг, текст и удаление
"""

from collections.abc import Mapping
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import Place, SectionUnavailableError

PLAN_KIND: Final = "plan"
AREA_GONE: Final = "Этого сервиса в планах больше нет: выбери другой"


class HttpRoadmap(ServiceClient):
    """
    Планы командного центра через API сервиса Roadmap
    """

    service_name = "Планы развития"
    unavailable_error = SectionUnavailableError

    async def places(self) -> list[Place]:
        """
        Сервисы «Осьминога», в планы которых можно добавить пункт
        """
        return [Place(area["area"], area["title"]) for area in (await self._read())["areas"]]

    async def add(self, area: str, text: str, kind: str = PLAN_KIND) -> str:
        """
        Добавить пункт плана или баг в конец списка сервиса и вернуть его id; неизвестный
        сервис — отказ
        """
        response = await self._send(
            "POST",
            "/roadmap/tasks",
            json={"kind": kind, "area": area, "text": text},
            expected=(HTTPStatus.UNPROCESSABLE_ENTITY,),
        )
        if response.status_code == HTTPStatus.UNPROCESSABLE_ENTITY:
            raise SectionUnavailableError(AREA_GONE)
        return response.json()["id"]

    async def item_text(self, item_id: str) -> str | None:
        """
        Текст пункта или None, если его нет
        """
        tasks = (await self._read())["tasks"]
        return next((task["text"] for task in tasks if task["id_"] == item_id), None)

    async def delete(self, item_id: str) -> bool:
        """
        Удалить пункт; False, если его нет
        """
        response = await self._send(
            "DELETE", f"/roadmap/tasks/{item_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def _read(self) -> Mapping[str, Any]:
        """
        Сервисы и записи; непонятный ответ — ошибка раздела
        """
        answer = (await self._send("GET", "/roadmap")).json()
        if not isinstance(answer.get("areas"), list) or not isinstance(answer.get("tasks"), list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return answer
