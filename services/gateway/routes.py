"""
Регистрация маршрутов сервисов Gateway
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response

from services.gateway.dependencies import GatewayDependencies, get_dependencies
from services.gateway.development import router as development
from services.gateway.proxy import forward_request
from services.gateway.utils.constant import Service

router = APIRouter()
router.include_router(development)


@router.put("/tasks/{task_id}", status_code=202)
@router.get("/tasks/{task_id}")
async def workflow_task(
    task_id: UUID,
    request: Request,
    dependencies: Annotated[GatewayDependencies, Depends(get_dependencies)],
) -> Response:
    """
    Передаёт создание и чтение фоновой задачи в Workflow
    """
    return await forward_request(request, dependencies, f"/tasks/{task_id}", Service.WORKFLOW)
