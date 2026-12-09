"""
Общие типы колонок PostgreSQL
"""

from enum import StrEnum

from sqlalchemy import Enum


def pg_enum(enum: type[StrEnum], name: str, schema: str) -> Enum:
    """
    Создать перечисление PostgreSQL со значениями членов StrEnum

    Порядок объявления членов задаёт порядок сортировки значений в базе.
    """
    return Enum(
        enum,
        name=name,
        schema=schema,
        values_callable=lambda members: [member.value for member in members],
    )
