"""
Контракты API залов-подборок и развески работ по залам
"""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import MISSING, BaseModel, ConfigDict, Field, StringConstraints

from services.common.schemas.schema import BaseObject
from services.museum.models.work import HALL_DESCRIPTION_LENGTH, HALL_TITLE_LENGTH
from services.museum.schema.work import Caption, ReadWork

HallTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=HALL_TITLE_LENGTH)
]
Description = Annotated[str, StringConstraints(max_length=HALL_DESCRIPTION_LENGTH)]
Position = Annotated[int, Field(ge=0)]


class CreateHall(BaseModel):
    """
    Контракт создания зала; новый зал встаёт последним
    """

    title: HallTitle
    description: Description = ""


class UpdateHall(BaseModel):
    """
    Контракт изменения зала; position переставляет зал среди остальных
    """

    title: HallTitle | MISSING = MISSING
    description: Description | MISSING = MISSING
    cover_work_id: UUID | None | MISSING = MISSING
    position: Position | MISSING = MISSING


class HallFilter(BaseModel):
    """
    Фильтры залов: пока не нужны, контракт общего репозитория требует модель
    """


class StoredHall(CreateHall):
    """
    Зал с местом в списке залов
    """

    position: int


class HangWork(BaseModel):
    """
    Повесить работу в зал: в конец развески, с необязательной подписью
    """

    work_id: UUID
    caption: Caption | None = None


class UpdateHangedWork(BaseModel):
    """
    Изменить место или подпись работы в зале
    """

    position: Position | MISSING = MISSING
    caption: Caption | None | MISSING = MISSING


class HallSummary(BaseObject):
    """
    Зал в списке: число работ и изображение-обложка
    """

    title: str
    description: str
    cover_work_id: UUID | None
    cover_image_id: UUID | None
    position: int
    works: int
    created_at: datetime


class HangedWork(BaseModel):
    """
    Работа в развеске зала с подписью этого зала
    """

    model_config = ConfigDict(from_attributes=True)

    position: int
    caption: str | None
    work: ReadWork


class ReadHall(HallSummary):
    """
    Зал с работами по порядку развески
    """

    exhibits: list[HangedWork]
