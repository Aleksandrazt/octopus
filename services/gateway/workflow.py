"""
Маршруты Workflow в Gateway
"""

from http import HTTPStatus
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Request, Response
from fastapi.responses import FileResponse

from services.common.timeouts import decision_timeout
from services.gateway.dependencies import Dependencies
from services.gateway.proxy import forward_request
from services.gateway.service_name import Service

router = APIRouter()


@router.get("/workflow/runs/{run_id}", response_class=FileResponse, include_in_schema=False)
async def workflow_run_page(run_id: UUID) -> FileResponse:
    """
    Открывает экран состояния запуска и решения конфликта
    """
    return FileResponse(Path(__file__).with_name("workflow_run.html"), media_type="text/html")


@router.put(
    "/runs/{run_id}", status_code=HTTPStatus.ACCEPTED, response_description="Workflow принял запуск"
)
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


@router.put("/runs/{run_id}/decision")
async def workflow_decision(run_id: UUID, request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт решение пользователя в Workflow
    """
    return await forward_request(
        request,
        dependencies,
        f"/runs/{run_id}/decision",
        Service.WORKFLOW,
        timeout=decision_timeout(),
    )


@router.put(
    "/tasks/{task_id}",
    status_code=HTTPStatus.ACCEPTED,
    response_description="Workflow принял задачу",
)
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
