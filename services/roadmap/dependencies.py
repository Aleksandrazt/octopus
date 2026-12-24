"""
Зависимости обработчиков Roadmap и общий ответ об отсутствующем объекте
"""

from typing import Annotated

from fastapi import Depends

from services.common.dependencies import state_dependency
from services.common.responses import not_found, ok
from services.common.schemas.response import OperationStatus
from services.roadmap.projects import ProjectService
from services.roadmap.service import RoadmapService

RoadmapServiceDependency = Annotated[
    RoadmapService, Depends(state_dependency("roadmap_service", RoadmapService))
]
ProjectServiceDependency = Annotated[
    ProjectService, Depends(state_dependency("project_service", ProjectService))
]


def found(exists: bool, missing: str) -> OperationStatus:
    """
    Ответ об успешной операции или 404 с причиной, если объекта нет
    """
    if not exists:
        raise not_found(missing)
    return ok()
