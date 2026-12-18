"""
Перечисления раздела «Здоровье и уход»
"""

from enum import StrEnum


class CarePeriod(StrEnum):
    """
    Время ухода за кожей; порядок объявления задаёт порядок сортировки в PostgreSQL
    """

    MORNING = "morning"
    EVENING = "evening"


class MedicineKind(StrEnum):
    """
    Что принимаю: витамин, добавку или лекарство
    """

    VITAMIN = "vitamin"
    SUPPLEMENT = "supplement"
    MEDICINE = "medicine"
