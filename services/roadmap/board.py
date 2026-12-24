"""
Командный центр для чтения: сервисы и записи со скриншотами по порядку
"""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from services.roadmap.contracts import ImageData, TaskData
from services.roadmap.enums import Area, TaskKind


@dataclass(frozen=True, slots=True)
class AreaEntry:
    """
    Сервис «Осьминога» или часть проекта, по которой раскладываются записи, и название
    """

    area: str
    title: str


@dataclass(frozen=True, slots=True)
class TaskEntry:
    """
    Пункт плана или баг со скриншотами по порядку
    """

    id_: UUID
    kind: TaskKind
    area: str
    text: str
    done: bool
    images: Sequence[UUID]


@dataclass(frozen=True, slots=True)
class RoadmapData:
    """
    Сервисы и все записи по порядку; modified_at — самое позднее изменение записей
    """

    modified_at: datetime | None
    areas: Sequence[AreaEntry]
    tasks: Sequence[TaskEntry]


@dataclass(frozen=True, slots=True)
class Progress:
    """
    Сколько записей сделано из всех
    """

    done: int
    total: int


@dataclass(frozen=True, slots=True)
class ProjectSummary:
    """
    Проект в списке с частями и прогрессом планов и багов
    """

    id_: UUID
    name: str
    areas: Sequence[AreaEntry]
    plans: Progress
    bugs: Progress


@dataclass(frozen=True, slots=True)
class ProjectBoard:
    """
    Проект с его частями и записями
    """

    id_: UUID
    name: str
    roadmap: RoadmapData


@dataclass(frozen=True, slots=True)
class OpenPlan:
    """
    Несделанный пункт плана с названиями проекта и части
    """

    id_: UUID
    project_id: UUID
    project: str
    area: str
    text: str


def task_entry(record: TaskData, area: str, images: Sequence[UUID]) -> TaskEntry:
    """
    Запись хранилища для чтения: в части area и со скриншотами
    """
    return TaskEntry(
        id_=record.id_,
        kind=TaskKind(record.kind),
        area=area,
        text=record.text,
        done=record.done,
        images=images,
    )


def build_board(
    areas: Sequence[AreaEntry], records: Sequence[TaskData], images: Sequence[ImageData] = ()
) -> RoadmapData:
    """
    Записи по частям в порядке areas; внутри части порядок хранилища сохраняется

    Запись неизвестной части показывается в «Общем», чтобы не пропасть из вида.
    """
    order = {entry.area: index for index, entry in enumerate(areas)}
    by_task: defaultdict[UUID, list[UUID]] = defaultdict(list)
    for image in images:
        by_task[image.task_id].append(image.id_)
    tasks = [
        task_entry(
            record,
            record.area if record.area in order else Area.GENERAL,
            by_task[record.id_],
        )
        for record in records
    ]
    return RoadmapData(
        modified_at=max((record.updated_at for record in records), default=None),
        areas=areas,
        tasks=sorted(tasks, key=lambda task: order[task.area]),
    )
