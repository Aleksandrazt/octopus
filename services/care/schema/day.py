"""
Контракт API дня ухода: уход за кожей и приёмы лекарств
"""

from datetime import date

from pydantic import BaseModel

from services.care.schema.medicine import DoseState
from services.care.schema.skin import ReadSlot


class CareDay(BaseModel):
    """
    Что сделать в этот день: уход утром и вечером и приёмы лекарств по времени
    """

    day: date
    skin: list[ReadSlot]
    doses: list[DoseState]
