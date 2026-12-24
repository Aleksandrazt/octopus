"""
Клиент командного центра: проекты и сервисы для выбора, новый пункт плана или баг, текст и
удаление
"""

from http import HTTPStatus
from typing import Final
from uuid import UUID

from services.telegram.callbacks import PROJECT_MARK
from services.telegram.contracts import Place, SectionUnavailableError
from services.telegram.models import (
    CREATED,
    ROADMAP_BOARD,
    ROADMAP_PROJECTS,
    ROADMAP_TASK,
    RoadmapProject,
)
from services.telegram.section_client import SectionClient

PLAN_KIND: Final = "plan"
# «Общее» есть у каждого проекта, поэтому его место — сам проект
GENERAL_AREA: Final = "general"
PROJECT_ICON: Final = "📁"
AREA_GONE: Final = "Этого сервиса в планах больше нет: выбери другой"
PROJECT_GONE: Final = "Этого проекта или его части больше нет: выбери другое место"


def project_place(project: RoadmapProject) -> Place:
    """
    Проект среди мест; без своих частей пункт сразу ложится в «Общее»
    """
    return Place(
        f"{PROJECT_MARK}{project['id_']}",
        f"{PROJECT_ICON} {project['name']}",
        nested=len(project["areas"]) > 1,
    )


class HttpRoadmap(SectionClient):
    """
    Планы командного центра и проектов через API сервиса Roadmap
    """

    service_name = "Планы развития"

    async def places(self, parent: str | None = None) -> list[Place]:
        """
        Проекты и за ними сервисы «Осьминога», а с parent — части этого проекта
        """
        projects = await self._projects()
        if parent is not None:
            return self._parts(projects, parent)
        board = self._parsed(ROADMAP_BOARD, await self._send("GET", "/roadmap"))
        services = [Place(area["area"], area["title"]) for area in board["areas"]]
        return [*map(project_place, projects), *services]

    async def add(self, place_id: str, text: str, kind: str = PLAN_KIND) -> str:
        """
        Добавить пункт плана или баг в конец списка места и вернуть его id; место, которого
        больше нет, — отказ
        """
        target = await self._target(place_id)
        response = await self._send(
            "POST",
            "/roadmap/tasks",
            json={"kind": kind, "text": text, **target},
            expected=(HTTPStatus.UNPROCESSABLE_ENTITY, HTTPStatus.NOT_FOUND),
        )
        if response.status_code in (HTTPStatus.UNPROCESSABLE_ENTITY, HTTPStatus.NOT_FOUND):
            raise SectionUnavailableError(PROJECT_GONE if "project_id" in target else AREA_GONE)
        return self._parsed(CREATED, response)["id"]

    async def item_text(self, item_id: str) -> str | None:
        """
        Текст пункта или None, если его нет
        """
        task = await self._found(ROADMAP_TASK, f"/roadmap/tasks/{item_id}")
        return None if task is None else task["text"]

    async def delete(self, item_id: str) -> bool:
        """
        Удалить пункт; False, если его нет
        """
        return await self._exists_after("DELETE", f"/roadmap/tasks/{item_id}")

    async def _projects(self) -> list[RoadmapProject]:
        """
        Проекты с частями; непонятный ответ — ошибка раздела
        """
        response = await self._send("GET", "/roadmap/projects")
        return self._parsed(ROADMAP_PROJECTS, response)["projects"]

    @staticmethod
    def _parts(projects: list[RoadmapProject], parent: str) -> list[Place]:
        """
        Части проекта; «Общее» ведёт в сам проект, остальные — в свою часть
        """
        for project in projects:
            if f"{PROJECT_MARK}{project['id_']}" == parent:
                return [
                    Place(parent if area["area"] == GENERAL_AREA else area["area"], area["title"])
                    for area in project["areas"]
                ]
        raise SectionUnavailableError(PROJECT_GONE)

    async def _target(self, place_id: str) -> dict[str, str]:
        """
        Поля новой записи для места: проект, часть проекта или сервис «Осьминога»

        В кнопку помещается только UUID части, поэтому её проект ищется в списке.
        """
        if place_id.startswith(PROJECT_MARK):
            return {"project_id": place_id.removeprefix(PROJECT_MARK), "area": GENERAL_AREA}
        try:
            area = UUID(place_id).hex
        except ValueError:
            return {"area": place_id}
        for project in await self._projects():
            if area in {part["area"] for part in project["areas"]}:
                return {"project_id": project["id_"], "area": area}
        raise SectionUnavailableError(PROJECT_GONE)
