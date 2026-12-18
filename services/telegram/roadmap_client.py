"""
Клиент командного центра: сервисы для выбора, новый пункт плана или баг, текст и удаление
"""

from http import HTTPStatus
from typing import Final

from services.telegram.contracts import Place, SectionUnavailableError
from services.telegram.models import CREATED, ROADMAP_BOARD, RoadmapBoard
from services.telegram.section_client import SectionClient

PLAN_KIND: Final = "plan"
AREA_GONE: Final = "Этого сервиса в планах больше нет: выбери другой"


class HttpRoadmap(SectionClient):
    """
    Планы командного центра через API сервиса Roadmap
    """

    service_name = "Планы развития"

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
        return self._parsed(CREATED, response)["id"]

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
        return await self._exists_after("DELETE", f"/roadmap/tasks/{item_id}")

    async def _read(self) -> RoadmapBoard:
        """
        Сервисы и записи; непонятный ответ — ошибка раздела
        """
        return self._parsed(ROADMAP_BOARD, await self._send("GET", "/roadmap"))
