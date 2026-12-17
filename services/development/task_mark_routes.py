"""
HTTP-маршруты своих отметок очерёдности задач Битрикс24
"""

from typing import Annotated, Final

from fastapi import APIRouter, Depends, Path

from services.common.constant.enums import Status
from services.common.dependencies import state_dependency
from services.common.schemas.response import OperationStatus
from services.development.schema.task_mark import ReadTaskMark, SetTaskMark, TaskMarkList
from services.development.task_marks import TaskMarkService

router = APIRouter(prefix="/task-marks", tags=["Task marks"])

get_task_marks = state_dependency("task_mark_service", TaskMarkService)

TaskMarkDependency = Annotated[TaskMarkService, Depends(get_task_marks)]
# Номер задачи хранится в колонке Integer PostgreSQL
TASK_ID_MAX: Final = 2**31 - 1
TaskId = Annotated[int, Path(gt=0, le=TASK_ID_MAX)]


@router.get("")
async def list_marks(service: TaskMarkDependency) -> TaskMarkList:
    """
    Возвращает все отметки задач
    """
    return TaskMarkList(items=[ReadTaskMark.model_validate(mark) for mark in await service.marks()])


@router.put("/{task_id}")
async def set_mark(
    task_id: TaskId, body: SetTaskMark, service: TaskMarkDependency
) -> OperationStatus:
    """
    Ставит задаче отметку; повтор запроса безопасен
    """
    await service.mark(task_id, body.queue)
    return OperationStatus(status=Status.OK)


@router.delete("/{task_id}")
async def clear_mark(task_id: TaskId, service: TaskMarkDependency) -> OperationStatus:
    """
    Снимает отметку задачи; без отметки ответ тот же
    """
    await service.unmark(task_id)
    return OperationStatus(status=Status.OK)
