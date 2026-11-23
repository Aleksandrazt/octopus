"""
Маршруты проектов Development в Gateway
"""

from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from services.gateway.dependencies import GatewayDependencies, get_dependencies
from services.gateway.utils.constant import Service

router = APIRouter(prefix="/projects", tags=["Development"])
Dependencies = Annotated[GatewayDependencies, Depends(get_dependencies)]


async def forward_project_request(
    request: Request, dependencies: GatewayDependencies, path: str
) -> Response:
    """
    Передать запрос в Development и сохранить статус и тело его ответа
    """
    url = dependencies.urls[Service.DEVELOPMENT].rstrip("/") + path
    headers = {name: request.headers[name] for name in ("content-type",) if name in request.headers}
    try:
        upstream = await dependencies.client.request(
            request.method,
            url,
            params=request.query_params.multi_items(),
            content=await request.body(),
            headers=headers,
        )
    except httpx.TimeoutException as exc:
        raise HTTPException(504, "Development did not respond in time") from exc
    except httpx.RequestError as exc:
        raise HTTPException(503, "Development is unavailable") from exc
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers={
            name: upstream.headers[name]
            for name in ("content-type", "location")
            if name in upstream.headers
        },
    )


@router.get("")
@router.post("", status_code=201)
async def projects(request: Request, dependencies: Dependencies) -> Response:
    """
    Получить список проектов или создать проект
    """
    return await forward_project_request(request, dependencies, "/projects")


@router.post("/bulk-delete")
async def delete_projects(request: Request, dependencies: Dependencies) -> Response:
    """
    Удалить проекты по их идентификаторам
    """
    return await forward_project_request(request, dependencies, "/projects/bulk-delete")


@router.get("/{project_id}")
@router.patch("/{project_id}")
async def project(project_id: UUID, request: Request, dependencies: Dependencies) -> Response:
    """
    Прочитать или обновить проект
    """
    return await forward_project_request(request, dependencies, f"/projects/{project_id}")
