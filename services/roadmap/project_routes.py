"""
Маршруты проектов: список, планы и баги проекта, его части и открытые пункты
"""

from http import HTTPStatus
from typing import Final
from uuid import UUID

from fastapi import APIRouter

from services.common.responses import not_found
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.roadmap.dependencies import ProjectServiceDependency, found
from services.roadmap.schema import (
    AreaTitle,
    OpenPlans,
    ProjectInfo,
    ProjectName,
    ProjectRoadmap,
    ProjectsList,
    Roadmap,
    RoadmapExport,
)

PROJECT_NOT_FOUND: Final = "Проект не найден"
AREA_NOT_FOUND: Final = "Часть проекта не найдена"

router = APIRouter(prefix="/roadmap", tags=["Projects"])


@router.get("/projects")
async def read_projects(service: ProjectServiceDependency) -> ProjectsList:
    """
    Получить проекты с прогрессом планов и багов
    """
    return ProjectsList(
        projects=[
            ProjectInfo.model_validate(project, from_attributes=True)
            for project in await service.all()
        ]
    )


@router.get("/open-plans")
async def read_open_plans(service: ProjectServiceDependency) -> OpenPlans:
    """
    Получить несделанные пункты планов всех проектов, например для плана дня
    """
    return OpenPlans.model_validate({"plans": await service.open_plans()}, from_attributes=True)


@router.post("/projects", status_code=HTTPStatus.CREATED)
async def create_project(record: ProjectName, service: ProjectServiceDependency) -> CreatedRecord:
    """
    Создать проект
    """
    return CreatedRecord(id=await service.create(record))


@router.get("/projects/{project_id}")
async def read_project(project_id: UUID, service: ProjectServiceDependency) -> ProjectRoadmap:
    """
    Получить части, планы и баги проекта
    """
    board = await service.read(project_id)
    if board is None:
        raise not_found(PROJECT_NOT_FOUND)
    roadmap = Roadmap.model_validate(board.roadmap, from_attributes=True)
    return ProjectRoadmap(id_=board.id_, name=board.name, **dict(roadmap))


@router.patch("/projects/{project_id}")
async def rename_project(
    project_id: UUID, record: ProjectName, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Переименовать проект
    """
    return found(await service.rename(project_id, record), PROJECT_NOT_FOUND)


@router.delete("/projects/{project_id}")
async def delete_project(project_id: UUID, service: ProjectServiceDependency) -> OperationStatus:
    """
    Удалить проект со всеми записями и скриншотами
    """
    return found(await service.delete(project_id), PROJECT_NOT_FOUND)


@router.get("/projects/{project_id}/export")
async def export_project(project_id: UUID, service: ProjectServiceDependency) -> RoadmapExport:
    """
    Выгрузить планы и баги проекта в Markdown
    """
    markdown = await service.export(project_id)
    if markdown is None:
        raise not_found(PROJECT_NOT_FOUND)
    return RoadmapExport(markdown=markdown)


@router.post("/projects/{project_id}/areas", status_code=HTTPStatus.CREATED)
async def add_area(
    project_id: UUID, record: AreaTitle, service: ProjectServiceDependency
) -> CreatedRecord:
    """
    Добавить часть проекта
    """
    return CreatedRecord(id=await service.add_area(project_id, record))


@router.patch("/projects/{project_id}/areas/{area_id}")
async def rename_area(
    project_id: UUID, area_id: UUID, record: AreaTitle, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Переименовать часть проекта
    """
    return found(await service.rename_area(project_id, area_id, record), AREA_NOT_FOUND)


@router.delete("/projects/{project_id}/areas/{area_id}")
async def delete_area(
    project_id: UUID, area_id: UUID, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Удалить часть проекта; её записи переезжают в «Общее»
    """
    return found(await service.delete_area(project_id, area_id), AREA_NOT_FOUND)
