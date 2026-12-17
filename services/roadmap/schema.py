"""
Контракты API планов проекта
"""

from datetime import datetime
from enum import StrEnum
from typing import Annotated
from uuid import UUID

from pydantic import MISSING, BaseModel, Field, StringConstraints, computed_field

from services.common.schemas.schema import BaseObject
from services.roadmap.enums import ItemPriority, ItemStatus
from services.roadmap.limits import TEXT_LENGTH, TITLE_LENGTH

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
ItemText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TEXT_LENGTH)
]
# Новое место записи среди соседей; число больше их количества ставит запись в конец
Position = Annotated[int, Field(ge=0)]


class Progress(StrEnum):
    """
    Состояние раздела по его пунктам
    """

    DONE = "done"
    IN_PROGRESS = "in_progress"
    PLANNED = "planned"
    # Раздел без пунктов
    NOTES = "notes"


class Counts(BaseModel):
    """
    Сколько пунктов сделано из общего числа; отменённые не учитываются
    """

    done: int
    total: int

    @computed_field
    @property
    def percent(self) -> int:
        """
        Доля сделанного в процентах, округлённая вниз
        """
        return self.done * 100 // self.total if self.total else 0

    def __add__(self, other: "Counts") -> "Counts":
        """
        Сложить счётчики разделов или частей
        """
        return Counts(done=self.done + other.done, total=self.total + other.total)


NO_ITEMS = Counts(done=0, total=0)


class PlanItem(BaseObject):
    """
    Пункт плана
    """

    text: str
    status: ItemStatus
    priority: ItemPriority | None

    @computed_field
    @property
    def done(self) -> bool:
        """
        Сделан ли пункт; поле осталось от разбора документа с флажками
        """
        return self.status == ItemStatus.DONE


class PlanSection(BaseObject):
    """
    Раздел с пунктами по порядку
    """

    title: str
    items: list[PlanItem]

    @computed_field
    @property
    def counts(self) -> Counts:
        """
        Сделанные и все неотменённые пункты раздела
        """
        active = [item for item in self.items if item.status != ItemStatus.CANCELLED]
        return Counts(done=sum(item.done for item in active), total=len(active))

    @computed_field
    @property
    def progress(self) -> Progress:
        """
        Сделан, в работе, впереди или раздел без пунктов
        """
        if not self.items:
            return Progress.NOTES
        counts = self.counts
        if counts.done == counts.total:
            return Progress.DONE
        started = counts.done or any(item.status == ItemStatus.IN_PROGRESS for item in self.items)
        return Progress.IN_PROGRESS if started else Progress.PLANNED


class PlanPart(BaseObject):
    """
    Часть плана: «Что сделано», «Планы развития» и другие
    """

    title: str
    sections: list[PlanSection]

    @computed_field
    @property
    def counts(self) -> Counts:
        """
        Пункты всех разделов части
        """
        return sum((section.counts for section in self.sections), NO_ITEMS)


class Stage(BaseModel):
    """
    Строка карты этапов
    """

    title: str
    status: str
    result: str


class Roadmap(BaseModel):
    """
    Планы проекта

    modified_at — самое позднее время создания или правки части, раздела или пункта;
    удаление записей и перенос карты этапов его не двигают. У пустых планов его нет.
    """

    modified_at: datetime | None
    stages: list[Stage]
    parts: list[PlanPart]

    @computed_field
    @property
    def counts(self) -> Counts:
        """
        Пункты всех частей
        """
        return sum((part.counts for part in self.parts), NO_ITEMS)


class ImportResult(BaseModel):
    """
    Итог переноса планов из документа; imported=False, если планы уже были в базе
    """

    imported: bool
    parts: int
    sections: int
    items: int


class RoadmapExport(BaseModel):
    """
    Планы в формате Markdown для docs/progress.md
    """

    markdown: str


class CreatePart(BaseModel):
    """
    Контракт новой части; она встаёт последней
    """

    title: Title


class UpdatePart(BaseModel):
    """
    Контракт изменения части; пропущенные поля сохраняют значения
    """

    title: Title | MISSING = MISSING
    position: Position | MISSING = MISSING


class CreateSection(BaseModel):
    """
    Контракт нового раздела; он встаёт последним в части
    """

    part_id: UUID
    title: Title


class UpdateSection(BaseModel):
    """
    Контракт изменения раздела; смена части переносит раздел в её конец или на position
    """

    title: Title | MISSING = MISSING
    part_id: UUID | MISSING = MISSING
    position: Position | MISSING = MISSING


class CreateItem(BaseModel):
    """
    Контракт нового пункта; он встаёт последним в разделе
    """

    section_id: UUID
    text: ItemText
    status: ItemStatus = ItemStatus.PLANNED
    priority: ItemPriority | None = None


class UpdateItem(BaseModel):
    """
    Контракт изменения пункта; смена раздела переносит пункт в его конец или на position
    """

    text: ItemText | MISSING = MISSING
    status: ItemStatus | MISSING = MISSING
    priority: ItemPriority | None | MISSING = MISSING
    section_id: UUID | MISSING = MISSING
    position: Position | MISSING = MISSING
