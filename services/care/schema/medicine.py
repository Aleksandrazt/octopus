"""
Контракты API лекарств, витаминов и отметок о приёме
"""

from datetime import date, datetime, time
from typing import Annotated, Final, Self, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from services.care.enums import MedicineKind
from services.care.schema.fields import Search, Title, Weekday
from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField

MAX_TIMES: Final = 12

Dose = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Weekdays = Annotated[list[Weekday], AfterValidator(lambda days: sorted(set(days)))]


def minutes_only(values: list[time]) -> list[time]:
    """
    Время приёмов с точностью до минуты, без повторов и по возрастанию
    """
    return sorted({value.replace(second=0, microsecond=0, tzinfo=None) for value in values})


DoseTimes = Annotated[list[time], Field(max_length=MAX_TIMES), AfterValidator(minutes_only)]
DoseTime = Annotated[time, AfterValidator(lambda value: minutes_only([value])[0])]


def check_course(starts_on: date | None, ends_on: date | None) -> None:
    """
    Отклонить курс, который заканчивается раньше, чем начался
    """
    if starts_on is not None and ends_on is not None and ends_on < starts_on:
        raise ValueError("Курс не может закончиться раньше, чем начался")


class MedicineFields(BaseModel):
    """
    Необязательные поля лекарства, общие для создания и изменения
    """

    dose: Dose | None = None
    notes: str | None = None
    starts_on: date | None = None
    ends_on: date | None = None


class CreateMedicine(MedicineFields):
    """
    Контракт создания лекарства или витамина с расписанием приёма
    """

    title: Title
    kind: MedicineKind = MedicineKind.VITAMIN
    times: DoseTimes = Field(default_factory=list)
    weekdays: Weekdays = Field(default_factory=list)
    active: bool = True

    @model_validator(mode="after")
    def course_order(self) -> Self:
        """
        Проверить, что курс заканчивается не раньше начала
        """
        check_course(self.starts_on, self.ends_on)
        return self


class UpdateMedicine(MedicineFields):
    """
    Контракт изменения лекарства; пропущенные поля сохраняют значения

    Порядок дат курса при частичном изменении проверяет база.
    """

    title: Title | MISSING = MISSING
    kind: MedicineKind | MISSING = MISSING
    times: DoseTimes | MISSING = MISSING
    weekdays: Weekdays | MISSING = MISSING
    active: bool | MISSING = MISSING

    @model_validator(mode="after")
    def course_order(self) -> Self:
        """
        Проверить порядок дат курса, если в запросе есть обе
        """
        check_course(self.starts_on, self.ends_on)
        return self


class MedicineFilter(BaseModel):
    """
    Фильтры списка лекарств
    """

    kind: list[MedicineKind] | None = None
    active: bool | None = None
    search: Search | None = None


class MedicineSortField(SortField):
    """
    Поля сортировки лекарств
    """

    TITLE = "title", str
    KIND = "kind", MedicineKind
    CREATED_AT = "created_at", cast(type, AwareDatetime)


class MedicineListQuery(MedicineFilter, SortedPagination[MedicineSortField]):
    """
    Параметры списка лекарств
    """

    def filters(self) -> MedicineFilter:
        """
        Выделить фильтры из параметров списка
        """
        return MedicineFilter.model_validate(
            self.model_dump(include=set(MedicineFilter.model_fields))
        )


class ReadMedicine(BaseObject):
    """
    Чтение лекарства
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    kind: MedicineKind
    dose: str | None
    notes: str | None
    times: list[time]
    weekdays: list[int]
    starts_on: date | None
    ends_on: date | None
    active: bool
    created_at: datetime
    updated_at: datetime


class MedicinePage(BaseModel):
    """
    Страница лекарств и курсор следующей страницы
    """

    items: list[ReadMedicine]
    next_cursor: str | None


class MarkIntake(BaseModel):
    """
    Отметка приёма: выпито или нет в этот день в это время по расписанию
    """

    day: date
    time: DoseTime
    taken: bool = True


class DoseState(BaseModel):
    """
    Приём по расписанию и отметка о нём
    """

    medicine_id: UUID
    title: str
    kind: MedicineKind
    dose: str | None
    time: time
    taken: bool
    taken_at: datetime | None


class DayIntakes(BaseModel):
    """
    Все приёмы дня по времени
    """

    day: date
    doses: list[DoseState]
