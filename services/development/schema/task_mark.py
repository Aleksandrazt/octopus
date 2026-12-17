"""
Контракты своих отметок очерёдности задач Битрикс24
"""

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from services.development.enums import TaskQueue

__all__ = ["ReadTaskMark", "SetTaskMark", "TaskMarkList", "TaskQueue"]


class SetTaskMark(BaseModel):
    """
    Новая отметка задачи; повторная установка той же отметки ничего не меняет
    """

    model_config = ConfigDict(extra="forbid")

    queue: TaskQueue


class ReadTaskMark(BaseModel):
    """
    Отметка задачи
    """

    model_config = ConfigDict(from_attributes=True)

    task_id: int
    queue: TaskQueue
    updated_at: datetime


class TaskMarkList(BaseModel):
    """
    Все отметки: их мало, поэтому список отдаётся целиком
    """

    items: list[ReadTaskMark]
