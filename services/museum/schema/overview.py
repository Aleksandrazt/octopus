"""
Контракты API обзора коллекции: группы работ для навигации
"""

from uuid import UUID

from pydantic import BaseModel

from services.museum.enums import WorkKind


class Group[KeyT](BaseModel):
    """
    Группа работ: ключ, число работ и обложка последней добавленной работы с изображением
    """

    key: KeyT
    count: int
    cover_image_id: UUID | None


class Overview(BaseModel):
    """
    Коллекция в разрезах: всего работ, авторы, виды, теги и века
    """

    total: int
    authors: list[Group[str]]
    kinds: list[Group[WorkKind]]
    tags: list[Group[str]]
    centuries: list[Group[int]]
    places: list[Group[str]]
