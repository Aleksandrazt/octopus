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
task_marks_router = APIRouter(prefix="/task-marks", tags=["Task marks"])
BITRIX_RESPONSE_TIMEOUT: Final = INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
# Доска собирает до 10 страниц Битрикс24 подряд
BITRIX_BOARD_RESPONSE_TIMEOUT: Final = (
    10 * INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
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


@task_marks_router.get("")
async def task_marks(request: Request, dependencies: Dependencies) -> Response:
    """
    Передаёт запрос своих отметок очерёдности задач в Development
    """
    return await forward_request(request, dependencies, "/task-marks", Service.DEVELOPMENT)


@task_marks_router.put("/{task_id}")
@task_marks_router.delete("/{task_id}")
async def task_mark(
    task_id: Annotated[int, Path(gt=0)], request: Request, dependencies: Dependencies
) -> Response:
    """
    Ставит или снимает отметку очерёдности задачи
    """
    return await forward_request(
        request, dependencies, f"/task-marks/{task_id}", Service.DEVELOPMENT
    )
