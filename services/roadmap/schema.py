"""
Контракты API командного центра: планы и баги по сервисам
"""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import MISSING, BaseModel, Field, StringConstraints

from services.common.schemas.schema import BaseObject
from services.roadmap.enums import Area, TaskKind
from services.roadmap.limits import TEXT_LENGTH

TaskText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TEXT_LENGTH)
]
# Новое место записи среди записей того же вида и сервиса; число больше их количества — конец
Position = Annotated[int, Field(ge=0)]


class AreaInfo(BaseModel):
    """
    Сервис, по которому раскладываются записи
    """

    area: Area
    title: str


class Task(BaseObject):
    """
    Пункт плана или баг; порядок в списке сервиса задаёт важность
    """

    kind: TaskKind
    area: Area
    text: str
    done: bool
    # Скриншоты по порядку; файл отдаёт GET /roadmap/images/{id}/content
    images: list[UUID] = Field(default_factory=list)


class Roadmap(BaseModel):
    """
    Сервисы и все записи по порядку: по сервисам в порядке areas, внутри — сверху вниз

    modified_at — самое позднее время создания или правки записи; у пустого центра его нет.
    """

    modified_at: datetime | None
    areas: list[AreaInfo]
    tasks: list[Task]


class RoadmapExport(BaseModel):
    """
    Планы и баги в формате Markdown
    """

    markdown: str


class CreateTask(BaseModel):
    """
    Контракт новой записи; без position она встаёт последней в своём сервисе
    """

    kind: TaskKind = TaskKind.PLAN
    area: Area
    text: TaskText
    position: Position | MISSING = MISSING


class UpdateTask(BaseModel):
    """
    Контракт изменения записи; смена сервиса переносит её в конец или на position
    """

    text: TaskText | MISSING = MISSING
    done: bool | MISSING = MISSING
    area: Area | MISSING = MISSING
    position: Position | MISSING = MISSING


class ImageSlot(BaseModel):
    """
    Метаданные нового скриншота для сохранения в базе
    """

    id_: UUID
    task_id: UUID
    content_type: str
    size: int
    position: int
