"""
Маршруты проектов Development в Gateway
"""

from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Path, Request, Response

from services.common.timeouts import GATEWAY_RESPONSE_MARGIN_SECONDS, INTEGRATION_REQUEST_SECONDS
from services.gateway.dependencies import Dependencies
from services.gateway.proxy import forward_request
from services.gateway.service_name import Service

router = APIRouter(prefix="/projects", tags=["Development"])
bitrix_router = APIRouter(prefix="/bitrix/tasks", tags=["Bitrix24"])
bitrix_groups_router = APIRouter(prefix="/bitrix/groups", tags=["Bitrix24"])
runs_router = APIRouter(prefix="/development/runs", tags=["Development"])
BITRIX_RESPONSE_TIMEOUT: Final = INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
# Доска собирает до 10 страниц Битрикс24 подряд
BITRIX_BOARD_RESPONSE_TIMEOUT: Final = (
    10 * INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
)
START_RUN_RESPONSE_TIMEOUT: Final = (
    2 * INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
)


@runs_router.get("")
async def development_history(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запрос журнала запусков в Workflow
    """
    return await forward_request(request, dependencies, "/development/runs", Service.WORKFLOW)


@runs_router.put("/{run_id}", status_code=HTTPStatus.ACCEPTED)
async def start_development(run_id: UUID, request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запуск настроенного сценария в Development
    """
    return await forward_request(
        request,
        dependencies,
        f"/development/runs/{run_id}",
        Service.DEVELOPMENT,
        timeout=START_RUN_RESPONSE_TIMEOUT,
    )


@runs_router.post("/{run_id}/completion")
async def describe_completion(
    run_id: UUID, request: Request, dependencies: Dependencies
) -> Response:
    """
    Запрашивает текст закрытия завершённой задачи разработки
    """
    return await forward_request(
        request, dependencies, f"/development/runs/{run_id}/completion", Service.WORKFLOW
    )


@runs_router.put("/{run_id}/review/{request_id}", status_code=HTTPStatus.ACCEPTED)
async def request_review(
    run_id: UUID, request_id: UUID, request: Request, dependencies: Dependencies
) -> Response:
    """
    Передаёт ручные замечания и запрос повторной проверки в Workflow
    """
    return await forward_request(
        request, dependencies, f"/development/runs/{run_id}/review/{request_id}", Service.WORKFLOW
    )


@bitrix_router.get("")
async def bitrix_tasks(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт фильтры и запрос списка задач в Development
    """
    return await forward_request(
        request, dependencies, "/bitrix/tasks", Service.DEVELOPMENT, timeout=BITRIX_RESPONSE_TIMEOUT
    )


@bitrix_router.get("/board")
async def bitrix_board(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запрос всей выборки задач со сводкой по проектам в Development
    """
    return await forward_request(
        request,
        dependencies,
        "/bitrix/tasks/board",
        Service.DEVELOPMENT,
        timeout=BITRIX_BOARD_RESPONSE_TIMEOUT,
    )


@bitrix_router.get("/{task_id}")
async def bitrix_task(
    task_id: Annotated[int, Path(gt=0)], request: Request, dependencies: Dependencies
) -> Response:
    """
    Передаёт запрос карточки задачи в Development
    """
    return await forward_request(
        request,
        dependencies,
        f"/bitrix/tasks/{task_id}",
        Service.DEVELOPMENT,
        timeout=BITRIX_RESPONSE_TIMEOUT,
    )


@bitrix_router.get("/{task_id}/comments")
async def bitrix_task_comments(
    task_id: Annotated[int, Path(gt=0)], request: Request, dependencies: Dependencies
) -> Response:
    """
    Передаёт запрос комментариев задачи в Development
    """
    return await forward_request(
        request,
        dependencies,
        f"/bitrix/tasks/{task_id}/comments",
        Service.DEVELOPMENT,
        timeout=BITRIX_RESPONSE_TIMEOUT,
    )


@bitrix_groups_router.get("")
async def bitrix_groups(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запрос проектов Битрикс24 в Development
    """
    return await forward_request(
        request,
        dependencies,
        "/bitrix/groups",
        Service.DEVELOPMENT,
        timeout=BITRIX_RESPONSE_TIMEOUT,
    )


@router.get("")
@router.post("", status_code=HTTPStatus.CREATED, response_description="Проект создан в Development")
async def projects(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запрос и возвращает фактический статус Development
    """
    return await forward_request(request, dependencies, "/projects", Service.DEVELOPMENT)


@router.put("/{project_id}/bitrix-groups")
async def project_bitrix_groups(
    project_id: UUID, request: Request, dependencies: Dependencies
) -> Response:
    """
    Задать проекты Битрикс24, которые ведутся в репозитории
    """
    return await forward_request(
        request, dependencies, f"/projects/{project_id}/bitrix-groups", Service.DEVELOPMENT
    )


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
