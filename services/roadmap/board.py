"""
Командный центр для чтения: сервисы и записи со скриншотами по порядку
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from services.roadmap.enums import Area, TaskKind


@dataclass(frozen=True, slots=True)
class AreaEntry:
    """
    Сервис, по которому раскладываются записи, и его название
    """

    area: Area
    title: str


@dataclass(frozen=True, slots=True)
class TaskEntry:
    """
    Пункт плана или баг со скриншотами по порядку
    """

    id_: UUID
    kind: TaskKind
    area: Area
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
