"""
Маршруты проектов Development в Gateway
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response

from services.gateway.dependencies import GatewayDependencies, get_dependencies
from services.gateway.proxy import forward_request
from services.gateway.utils.constant import Service

router = APIRouter(prefix="/projects", tags=["Development"])
Dependencies = Annotated[GatewayDependencies, Depends(get_dependencies)]


@router.get("")
@router.post("", status_code=201)
async def projects(request: Request, dependencies: Dependencies) -> Response:
    """
    Получить список проектов или создать проект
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
