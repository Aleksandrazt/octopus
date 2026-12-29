"""
HTTP-маршруты просмотра задач и проектов Битрикс24
"""

from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query
from fastapi.responses import StreamingResponse

from services.common.dependencies import state_dependency
from services.common.file_responses import streamed_file_response
from services.development.bitrix_service import BitrixService
from services.development.schema.bitrix import (
    BitrixCommentList,
    BitrixGroupList,
    BitrixGroupSummary,
    BitrixPlanStage,
    BitrixTask,
    BitrixTaskBoard,
    BitrixTaskPage,
    BitrixTaskPlan,
    TaskQuery,
)

router = APIRouter(prefix="/bitrix/tasks", tags=["Bitrix24"])
groups_router = APIRouter(prefix="/bitrix/groups", tags=["Bitrix24"])
plan_router = APIRouter(prefix="/bitrix/plan", tags=["Bitrix24"])
files_router = APIRouter(prefix="/bitrix/files", tags=["Bitrix24"])

get_bitrix = state_dependency("bitrix_service", BitrixService)

BitrixDependency = Annotated[BitrixService, Depends(get_bitrix)]
TaskId = Annotated[int, Path(gt=0)]
FileId = Annotated[int, Path(gt=0)]


@router.get("")
async def list_tasks(
    query: Annotated[TaskQuery, Query()], bitrix: BitrixDependency
) -> BitrixTaskPage:
    """
    Возвращает страницу задач с фильтрами и сортировкой
    """
    page = await bitrix.page(query)
    return BitrixTaskPage(items=page.items, next_start=page.next_start)


@router.get("/board")
async def task_board(
    query: Annotated[TaskQuery, Query()], bitrix: BitrixDependency
) -> BitrixTaskBoard:
    """
    Возвращает всю выборку задач до лимита со сводкой по проектам
    """
    board = await bitrix.board(query)
    return BitrixTaskBoard(
        items=board.items,
        groups=[BitrixGroupSummary(**asdict(group)) for group in board.groups],
        truncated=board.truncated,
    )


@router.get("/{task_id}")
async def read_task(task_id: TaskId, bitrix: BitrixDependency) -> BitrixTask:
    """
    Возвращает карточку выбранной задачи
    """
    return await bitrix.task(task_id)


@router.get("/{task_id}/comments")
async def task_comments(task_id: TaskId, bitrix: BitrixDependency) -> BitrixCommentList:
    """
    Возвращает комментарии выбранной задачи
    """
    return BitrixCommentList(items=await bitrix.comments(task_id))


@plan_router.get("")
async def task_plan(bitrix: BitrixDependency) -> BitrixTaskPlan:
    """
    Возвращает личный план владельца вебхука по колонкам
    """
    plan = await bitrix.plan()
    return BitrixTaskPlan(
        owner_id=plan.owner_id,
        stages=[
            BitrixPlanStage(
                id=column.stage.id,
                title=column.stage.title,
                unplanned=column.stage.unplanned,
                items=column.items,
            )
            for column in plan.columns
        ],
        truncated=plan.truncated,
    )


@files_router.get("/{file_id}/content")
async def file_content(file_id: FileId, bitrix: BitrixDependency) -> StreamingResponse:
    """
    Отдаёт файл из комментария: картинку для показа, остальное для скачивания
    """
    content = await bitrix.file(file_id)
    return streamed_file_response(content.head, content.rest)


@groups_router.get("")
async def list_groups(bitrix: BitrixDependency) -> BitrixGroupList:
    """
    Возвращает проекты Битрикс24 владельца вебхука
    """
    return BitrixGroupList(items=await bitrix.groups())
