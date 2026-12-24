"""
Части, по которым раскладываются записи: сервисы «Осьминога» или свои части проекта
"""

from collections.abc import Sequence
from typing import Final
from uuid import UUID

from services.roadmap.board import AreaEntry
from services.roadmap.contracts import AreaData, RoadmapStores
from services.roadmap.enums import AREA_TITLES, Area

# «Общее» есть у каждого проекта: его нельзя переименовать или удалить
GENERAL_AREA: Final = AreaEntry(area=Area.GENERAL, title=AREA_TITLES[Area.GENERAL])
OCTOPUS_AREAS: Final = tuple(AreaEntry(area=area, title=AREA_TITLES[area]) for area in Area)


class ProjectNotFoundError(LookupError):
    """
    Проекта нет: в него нельзя добавить запись или часть
    """


class UnknownAreaError(ValueError):
    """
    У проекта нет такой части
    """


def project_areas(areas: Sequence[AreaData]) -> tuple[AreaEntry, ...]:
    """
    Части проекта по порядку: «Общее», затем свои; ключ своей части — её UUID без дефисов
    """
    return (GENERAL_AREA, *(AreaEntry(area=area.id_.hex, title=area.title) for area in areas))


async def require_area(stores: RoadmapStores, project_id: UUID | None, area: str) -> None:
    """
    Проверить, что часть есть у проекта или, без проекта, среди сервисов «Осьминога»

    Строка проекта блокируется: пока запись встаёт в часть, эту часть не удалят.
    """
    known = OCTOPUS_AREAS
    if project_id is not None:
        if not await stores.areas.lock_owner(project_id):
            raise ProjectNotFoundError(project_id)
        known = project_areas(await stores.areas.of_project(project_id))
    if area not in {entry.area for entry in known}:
        raise UnknownAreaError(area)
