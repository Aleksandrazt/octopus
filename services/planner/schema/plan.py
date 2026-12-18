"""
Контракты API дел на день и регулярных дел
"""

from datetime import date, datetime, time
from typing import Annotated, Final, Literal, Self
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from services.common.schemas.schema import BaseObject, CreatedRecord
from services.planner.enums import Frequency, PlanSource

TITLE_LENGTH: Final = 200
NOTES_LENGTH: Final = 5000
MAX_EVERY: Final = 365

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
Notes = Annotated[str, StringConstraints(strip_whitespace=True, max_length=NOTES_LENGTH)]
SourceRef = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Weekday = Annotated[int, Field(ge=1, le=7)]
Weekdays = Annotated[list[Weekday], AfterValidator(lambda days: sorted(set(days)))]
Every = Annotated[int, Field(ge=1, le=MAX_EVERY)]
# Через API дело создают вручную, из подсказки или напоминанием дневника; повторения
# регулярных дел создаёт сервис
ChosenSource = Literal[
    PlanSource.MANUAL,
    PlanSource.TRACKER,
    PlanSource.PUBLICATION,
    PlanSource.DIARY,
    PlanSource.ROADMAP,
    PlanSource.NOTES,
    PlanSource.RECIPE,
]


def check_time_order(start: time | None, end: time | None) -> None:
    """
    Отклонить конец без начала и конец не позже начала
    """
    if end is None:
        return
    if start is None:
        raise ValueError("Укажите время начала")
    if end <= start:
        raise ValueError("Конец должен быть позже начала")


class TimedFields(BaseModel):
    """
    Время дела, общее для дел дня и регулярных дел
    """

    @model_validator(mode="after")
    def time_order(self) -> Self:
        """
        Проверить порядок времени, если в запросе есть оба значения
        """
        start = getattr(self, "start_time", MISSING)
        end = getattr(self, "end_time", MISSING)
        if start is not MISSING and end is not MISSING:
            check_time_order(start, end)
        return self


class CreatePlanItem(TimedFields):
    """
    Контракт создания дела на день
    """

    day: date
    title: Title
    notes: Notes | None = None
    start_time: time | None = None
    end_time: time | None = None
    source: ChosenSource = PlanSource.MANUAL
    source_ref: SourceRef | None = None


class CreatedPlanItem(CreatedRecord):
    """
    Добавленное дело: created=False, если такое напоминание в этот день уже было
    """

    created: bool = True


class UpdatePlanItem(TimedFields):
    """
    Контракт изменения дела; пропущенные поля сохраняют значения

    Смена дня переносит дело, например невыполненное — на завтра.
    """

    day: date | MISSING = MISSING
    title: Title | MISSING = MISSING
    notes: Notes | None | MISSING = MISSING
    start_time: time | None | MISSING = MISSING
    end_time: time | None | MISSING = MISSING
    done: bool | MISSING = MISSING
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING


class ReadPlanItem(BaseObject):
    """
    Дело на день
    """

    model_config = ConfigDict(from_attributes=True)

    day: date
    title: str
    notes: str | None
    start_time: time | None
    end_time: time | None
    done: bool
    position: int
    source: PlanSource
    source_ref: str | None
    routine_id: UUID | None
    created_at: datetime
    updated_at: datetime


class CreateTemplate(TimedFields):
    """
    Контракт своей заготовки дела, например «Позаниматься на пианино»
    """

    title: Title
    notes: Notes | None = None
    start_time: time | None = None
    end_time: time | None = None


class ReadTemplate(BaseObject):
    """
    Своя заготовка дела
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    notes: str | None
    start_time: time | None
    end_time: time | None


class RecurrenceFields(TimedFields):
    """
    Проверка недельного повтора и порядка дат регулярного дела
    """

    @model_validator(mode="after")
    def schedule_is_complete(self) -> Self:
        """
        Потребовать дни недели у недельного повтора и конец не раньше начала
        """
        frequency = getattr(self, "frequency", MISSING)
        weekdays = getattr(self, "weekdays", MISSING)
        if frequency == Frequency.WEEKLY and weekdays is not MISSING and not weekdays:
            raise ValueError("Выберите дни недели")
        start = getattr(self, "start_date", MISSING)
        end = getattr(self, "end_date", MISSING)
        if start not in (MISSING, None) and end not in (MISSING, None) and end < start:
            raise ValueError("Дата окончания раньше даты начала")
        return self


class CreateRoutine(RecurrenceFields):
    """
    Контракт создания регулярного дела; без даты начала расписание идёт с сегодняшнего дня
    """

    title: Title
    notes: Notes | None = None
    start_time: time | None = None
    end_time: time | None = None
    frequency: Frequency
    every: Every = 1
    weekdays: Weekdays = []
    start_date: date | None = None
    end_date: date | None = None


class UpdateRoutine(RecurrenceFields):
    """
    Контракт изменения регулярного дела; пропущенные поля сохраняют значения
    """

    title: Title | MISSING = MISSING
    notes: Notes | None | MISSING = MISSING
    start_time: time | None | MISSING = MISSING
    end_time: time | None | MISSING = MISSING
    frequency: Frequency | MISSING = MISSING
    every: Every | MISSING = MISSING
    weekdays: Weekdays | MISSING = MISSING
    start_date: date | MISSING = MISSING
    end_date: date | None | MISSING = MISSING


class ReadRoutine(BaseObject):
    """
    Регулярное дело
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    notes: str | None
    start_time: time | None
    end_time: time | None
    frequency: Frequency
    every: int
    weekdays: list[int]
    start_date: date
    end_date: date | None
    created_at: datetime
    updated_at: datetime
