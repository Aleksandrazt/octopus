"""
Маршруты Workflow в Gateway
"""

from uuid import UUID

from fastapi import APIRouter, Request, Response

from services.gateway.dependencies import Dependencies
from services.gateway.proxy import forward_request
from services.gateway.service_name import Service

router = APIRouter()


@router.put("/runs/{run_id}", status_code=202, response_description="Workflow принял запуск")
@router.get("/runs/{run_id}")
async def workflow_run(
    run_id: UUID,
    request: Request,
    dependencies: Dependencies,
) -> Response:
    """
    Передаёт регистрацию и чтение сценария в Workflow
    """
    return await forward_request(request, dependencies, f"/runs/{run_id}", Service.WORKFLOW)


@router.put("/tasks/{task_id}", status_code=202, response_description="Workflow принял задачу")
@router.get("/tasks/{task_id}")
async def workflow_task(
    task_id: UUID,
    request: Request,
    dependencies: Dependencies,
) -> Response:
    """
    Передаёт создание и чтение фоновой задачи в Workflow
    """
    return await forward_request(request, dependencies, f"/tasks/{task_id}", Service.WORKFLOW)
