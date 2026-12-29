"""
Контракты своей раскладки задач Битрикс24 по дням
"""

import datetime as dt

from pydantic import BaseModel, ConfigDict


class SetTaskDay(BaseModel):
    """
    День работы над задачей; повторная установка того же дня ничего не меняет
    """

    model_config = ConfigDict(extra="forbid")

    day: dt.date


class ReadTaskDay(BaseModel):
    """
    Задача и её день
    """

    model_config = ConfigDict(from_attributes=True)

    task_id: int
    day: dt.date
    updated_at: dt.datetime


class TaskDayList(BaseModel):
    """
    Вся раскладка: записей мало, поэтому список отдаётся целиком
    """

    items: list[ReadTaskDay]
