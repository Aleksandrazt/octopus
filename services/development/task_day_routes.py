"""
HTTP-маршруты своей раскладки задач Битрикс24 по дням
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from services.common.dependencies import state_dependency
from services.common.responses import ok
from services.common.schemas.response import OperationStatus
from services.development.schema.task_day import ReadTaskDay, SetTaskDay, TaskDayList
from services.development.task_days import TaskDayService
from services.development.task_mark_routes import TaskId

router = APIRouter(prefix="/task-days", tags=["Task days"])

get_task_days = state_dependency("task_day_service", TaskDayService)

TaskDayDependency = Annotated[TaskDayService, Depends(get_task_days)]


@router.get("")
async def list_days(service: TaskDayDependency) -> TaskDayList:
    """
    Возвращает всю раскладку задач
    """
    return TaskDayList(items=[ReadTaskDay.model_validate(item) for item in await service.days()])


@router.put("/{task_id}")
async def set_day(task_id: TaskId, body: SetTaskDay, service: TaskDayDependency) -> OperationStatus:
    """
    Ставит задачу на день; повтор запроса безопасен
    """
    await service.place(task_id, body.day)
    return ok()


@router.delete("/{task_id}")
async def clear_day(task_id: TaskId, service: TaskDayDependency) -> OperationStatus:
    """
    Убирает задачу из раскладки; без записи ответ тот же
    """
    await service.release(task_id)
    return ok()
