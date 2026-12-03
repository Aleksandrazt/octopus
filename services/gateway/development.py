"""
Маршруты проектов Development в Gateway
"""

from uuid import UUID

from fastapi import APIRouter, Request, Response

from services.gateway.dependencies import Dependencies
from services.gateway.proxy import forward_request
from services.gateway.service_name import Service

router = APIRouter(prefix="/projects", tags=["Development"])


@router.get("")
@router.post("", status_code=201, response_description="Проект создан в Development")
async def projects(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запрос и возвращает фактический статус Development
    """
    return await forward_request(request, dependencies, "/projects", Service.DEVELOPMENT)


@router.post("/bulk-delete")
async def delete_projects(request: Request, dependencies: Dependencies) -> Response:
    """
    Удалить проекты по их идентификаторам
    """
    return await forward_request(
        request, dependencies, "/projects/bulk-delete", Service.DEVELOPMENT
    )


@router.get("/{project_id}")
@router.patch("/{project_id}")
async def project(project_id: UUID, request: Request, dependencies: Dependencies) -> Response:
    """
    Прочитать или обновить проект
    """
    return await forward_request(
        request, dependencies, f"/projects/{project_id}", Service.DEVELOPMENT
    )
