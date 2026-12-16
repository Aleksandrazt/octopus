"""
HTTP-маршруты просмотра задач и проектов Битрикс24
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query

from services.common.dependencies import state_dependency
from services.development.bitrix_client import BitrixClient
from services.development.schema.bitrix import (
    BitrixCommentList,
    BitrixGroupList,
    BitrixTask,
    BitrixTaskBoard,
    BitrixTaskPage,
    TaskQuery,
)

router = APIRouter(prefix="/bitrix/tasks", tags=["Bitrix24"])
groups_router = APIRouter(prefix="/bitrix/groups", tags=["Bitrix24"])

get_bitrix = state_dependency("bitrix_client", BitrixClient)

BitrixDependency = Annotated[BitrixClient, Depends(get_bitrix)]
TaskId = Annotated[int, Path(gt=0)]


@router.get("")
async def list_tasks(
    query: Annotated[TaskQuery, Query()], bitrix: BitrixDependency
) -> BitrixTaskPage:
    """
    Возвращает страницу задач с фильтрами и сортировкой
    """
    return await bitrix.fetch_page(query)


@router.get("/board")
async def task_board(
    query: Annotated[TaskQuery, Query()], bitrix: BitrixDependency
) -> BitrixTaskBoard:
    """
    Возвращает всю выборку задач до лимита со сводкой по проектам
    """
    return await bitrix.fetch_board(query)


@router.get("/{task_id}")
async def read_task(task_id: TaskId, bitrix: BitrixDependency) -> BitrixTask:
    """
    Возвращает карточку выбранной задачи
    """
    return await bitrix.get(task_id)


@router.get("/{task_id}/comments")
async def task_comments(task_id: TaskId, bitrix: BitrixDependency) -> BitrixCommentList:
    """
    Возвращает комментарии выбранной задачи
    """
    return await bitrix.comments(task_id)


@groups_router.get("")
async def list_groups(bitrix: BitrixDependency) -> BitrixGroupList:
    """
    Возвращает проекты Битрикс24 владельца вебхука
    """
    return await bitrix.groups()
