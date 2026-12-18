"""
Правило расписания приёма: какие приёмы лекарства положены на день
"""

from collections.abc import Sequence
from datetime import date, time
from typing import Protocol


class Schedule(Protocol):
    """
    Расписание приёма лекарства
    """

    times: Sequence[time]
    weekdays: Sequence[int]
    starts_on: date | None
    ends_on: date | None
    active: bool


def due_on(schedule: Schedule, day: date) -> bool:
    """
    Положен ли приём в этот день: лекарство принимается, курс идёт, день недели подходит

    Пустой список дней недели означает «каждый день».
    """
    if not schedule.active:
        return False
    if schedule.starts_on is not None and day < schedule.starts_on:
        return False
    if schedule.ends_on is not None and day > schedule.ends_on:
        return False
    return not schedule.weekdays or day.isoweekday() in schedule.weekdays


def due_times(schedule: Schedule, day: date) -> list[time]:
    """
    Время приёмов в этот день по возрастанию; приёмов нет — пустой список
    """
    return sorted(schedule.times) if due_on(schedule, day) else []
