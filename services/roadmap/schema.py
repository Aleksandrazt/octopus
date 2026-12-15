"""
Модели планов проекта
"""

from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, computed_field


class Progress(StrEnum):
    """
    Состояние раздела по его пунктам
    """

    DONE = "done"
    IN_PROGRESS = "in_progress"
    PLANNED = "planned"
    # Раздел без пунктов-флажков: только текст
    NOTES = "notes"


class PlanItem(BaseModel):
    """
    Пункт плана с флажком «сделано»
    """

    text: str
    done: bool


class Counts(BaseModel):
    """
    Сколько пунктов сделано из общего числа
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


class PlanSection(BaseModel):
    """
    Раздел документа третьего уровня с пунктами
    """

    title: str
    items: list[PlanItem]

    @computed_field
    @property
    def counts(self) -> Counts:
        """
        Сделанные и все пункты раздела
        """
        return Counts(done=sum(item.done for item in self.items), total=len(self.items))

    @computed_field
    @property
    def progress(self) -> Progress:
        """
        Сделан, в работе, впереди или раздел без пунктов
        """
        counts = self.counts
        if not counts.total:
            return Progress.NOTES
        if counts.done == counts.total:
            return Progress.DONE
        return Progress.IN_PROGRESS if counts.done else Progress.PLANNED


class PlanPart(BaseModel):
    """
    Часть документа второго уровня: «Что сделано», «Планы развития» и другие
    """

    title: str
    sections: list[PlanSection]

    @computed_field
    @property
    def counts(self) -> Counts:
        """
        Пункты всех разделов части
        """
        return Counts(
            done=sum(section.counts.done for section in self.sections),
            total=sum(section.counts.total for section in self.sections),
        )


class Stage(BaseModel):
    """
    Строка карты этапов
    """

    title: str
    status: str
    result: str


class Roadmap(BaseModel):
    """
    Планы проекта, разобранные из документа
    """

    title: str
    updated: str | None
    modified_at: datetime
    stages: list[Stage]
    parts: list[PlanPart]

    @computed_field
    @property
    def counts(self) -> Counts:
        """
        Пункты всего документа
        """
        return Counts(
            done=sum(part.counts.done for part in self.parts),
            total=sum(part.counts.total for part in self.parts),
        )
