"""
HTTP-маршруты просмотра задач Битрикс24
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request

from services.development.bitrix_client import BitrixClient
from services.development.schema.bitrix import BitrixTask, BitrixTaskPage, TaskQuery

router = APIRouter(prefix="/bitrix/tasks", tags=["Bitrix24"])


async def get_bitrix(request: Request) -> BitrixClient:
    """
    Возвращает адаптер Битрикс24 из состояния приложения
    """
    return request.app.state.bitrix_client


BitrixDependency = Annotated[BitrixClient, Depends(get_bitrix)]


@router.get("")
async def list_tasks(
    query: Annotated[TaskQuery, Query()], bitrix: BitrixDependency
) -> BitrixTaskPage:
    """
    Возвращает страницу задач с фильтрацией по сроку
    """
    return await bitrix.fetch_page(query)


@router.get("/{task_id}")
async def read_task(task_id: Annotated[int, Path(gt=0)], bitrix: BitrixDependency) -> BitrixTask:
    """
    Возвращает карточку выбранной задачи
    """
    return await bitrix.get(task_id)
