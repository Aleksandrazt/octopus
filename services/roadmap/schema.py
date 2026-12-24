"""
Контракты API командного центра: планы и баги по сервисам
"""

from datetime import datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import MISSING, BaseModel, Field, StringConstraints, model_validator

from services.common.schemas.schema import BaseObject
from services.roadmap.enums import Area, TaskKind
from services.roadmap.limits import (
    AREA_LENGTH,
    AREA_TITLE_LENGTH,
    PROJECT_NAME_LENGTH,
    TEXT_LENGTH,
)

TaskText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TEXT_LENGTH)
]
# Ключ части: сервис «Осьминога» из Area либо UUID части проекта без дефисов
AreaKey = Annotated[str, StringConstraints(min_length=1, max_length=AREA_LENGTH)]
# Новое место записи среди записей того же вида и сервиса; число больше их количества — конец
Position = Annotated[int, Field(ge=0)]


class AreaInfo(BaseModel):
    """
    Сервис «Осьминога» или часть проекта, по которой раскладываются записи
    """

    area: str
    title: str


class Task(BaseObject):
    """
    Пункт плана или баг; порядок в списке сервиса задаёт важность
    """

    kind: TaskKind
    area: str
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

    Без project_id запись попадает в командный центр «Осьминога».
    """

    kind: TaskKind = TaskKind.PLAN
    project_id: UUID | None = None
    area: AreaKey
    text: TaskText
    position: Position | MISSING = MISSING

    @model_validator(mode="after")
    def check_octopus_area(self) -> Self:
        """
        Проверить сервис «Осьминога»; части проекта знает только база, их проверяет сценарий
        """
        if self.project_id is None and self.area not in set(Area):
            raise ValueError("Неизвестный сервис")
        return self


class UpdateTask(BaseModel):
    """
    Контракт изменения записи; смена сервиса переносит её в конец или на position
    """

    text: TaskText | MISSING = MISSING
    done: bool | MISSING = MISSING
    area: AreaKey | MISSING = MISSING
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


class ProjectName(BaseModel):
    """
    Контракт нового проекта и его переименования
    """

    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=PROJECT_NAME_LENGTH),
    ]


class AreaTitle(BaseModel):
    """
    Контракт новой части проекта и её переименования
    """

    title: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=AREA_TITLE_LENGTH),
    ]


class ProgressInfo(BaseModel):
    """
    Сколько записей сделано из всех
    """

    done: int
    total: int


class ProjectInfo(BaseObject):
    """
    Проект в списке с частями и прогрессом планов и багов
    """

    name: str
    areas: list[AreaInfo]
    plans: ProgressInfo
    bugs: ProgressInfo


class ProjectsList(BaseModel):
    """
    Проекты в порядке создания
    """

    projects: list[ProjectInfo]


class ProjectRoadmap(Roadmap):
    """
    Части, планы и баги одного проекта
    """

    id_: UUID
    name: str


class OpenPlanInfo(BaseObject):
    """
    Несделанный пункт плана с названиями проекта и части
    """

    project_id: UUID
    project: str
    area: str
    text: str


class OpenPlans(BaseModel):
    """
    Несделанные пункты планов всех проектов
    """

    plans: list[OpenPlanInfo]
