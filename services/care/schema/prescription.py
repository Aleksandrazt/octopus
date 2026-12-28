"""
Контракты API назначений врача
"""

from datetime import date, datetime
from typing import Annotated, Final, cast
from uuid import UUID

from pydantic import MISSING, AwareDatetime, BaseModel, ConfigDict, StringConstraints

from services.care.schema.fields import Search, Title
from services.common.schemas.schema import BaseObject, FilteredQuery, SortedPagination
from services.common.schemas.sorting import SortField

MAX_INSTRUCTIONS: Final = 20_000

Doctor = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Instructions = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_INSTRUCTIONS)
]


class PrescriptionFields(BaseModel):
    """
    Необязательные поля назначения, общие для создания и изменения
    """

    doctor: Doctor | None = None
    instructions: Instructions | None = None


class CreatePrescription(PrescriptionFields):
    """
    Контракт создания назначения; фотографии загружаются отдельно
    """

    title: Title
    issued_on: date


class UpdatePrescription(PrescriptionFields):
    """
    Контракт изменения назначения; пропущенные поля сохраняют значения
    """

    title: Title | MISSING = MISSING
    issued_on: date | MISSING = MISSING


class PrescriptionFilter(BaseModel):
    """
    Фильтры списка назначений
    """

    search: Search | None = None


class PrescriptionSortField(SortField):
    """
    Поля сортировки назначений
    """

    ISSUED_ON = "issued_on", date
    TITLE = "title", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)


class PrescriptionListQuery(
    PrescriptionFilter,
    SortedPagination[PrescriptionSortField],
    FilteredQuery[PrescriptionFilter],
):
    """
    Параметры списка назначений
    """


class ImageSlot(BaseModel):
    """
    Метаданные новой фотографии для сохранения в базе
    """

    id_: UUID
    prescription_id: UUID
    content_type: str
    size: int
    position: int


class ReadPrescriptionImage(BaseObject):
    """
    Чтение фотографии; файл отдаёт GET /care/prescription-images/{id}/content
    """

    model_config = ConfigDict(from_attributes=True)

    content_type: str
    size: int


class ReadPrescription(BaseObject):
    """
    Чтение назначения с фотографиями по порядку
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    doctor: str | None
    issued_on: date
    instructions: str | None
    images: list[ReadPrescriptionImage]
    created_at: datetime
    updated_at: datetime


class PrescriptionPage(BaseModel):
    """
    Страница назначений и курсор следующей страницы
    """

    items: list[ReadPrescription]
    next_cursor: str | None
