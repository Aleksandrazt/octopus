"""
Контракты API дневника
"""

from datetime import date, datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import (
    MISSING,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    computed_field,
    model_validator,
)

from services.common.constant.enums import SortDirection
from services.common.schemas.schema import BaseObject, CursorPagination
from services.common.schemas.sorting import SortField, SortSpec

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Caption = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class CreateEntry(BaseModel):
    """
    Контракт создания записи; текст и заголовок необязательны
    """

    entry_date: date
    title: Title | None = None
    text: str | None = None


class UpdateEntry(BaseModel):
    """
    Контракт изменения записи; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    entry_date: date | MISSING = MISSING
    title: Title | None = None
    text: str | None = None


class UpdatePhoto(BaseModel):
    """
    Изменение подписи и места фотографии в записи
    """

    caption: Caption | None = None
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING


class EntryFilter(BaseModel):
    """
    Диапазон дат записей включительно
    """

    date_from: date | None = None
    date_to: date | None = None

    @model_validator(mode="after")
    def ordered_range(self) -> Self:
        """
        Проверить, что начало диапазона не позже конца
        """
        if self.date_from and self.date_to and self.date_from > self.date_to:
            raise ValueError("date_from не может быть позже date_to")
        return self


class EntrySortField(SortField):
    """
    Записи всегда упорядочены по дате
    """

    ENTRY_DATE = "entry_date", date


class EntryListQuery(EntryFilter, CursorPagination):
    """
    Параметры истории записей; по умолчанию новые записи первыми
    """

    direction: SortDirection = SortDirection.DESC

    def filters(self) -> EntryFilter:
        """
        Выделить диапазон дат из параметров списка
        """
        return EntryFilter(date_from=self.date_from, date_to=self.date_to)

    def sort(self) -> SortSpec[EntrySortField]:
        """
        Вернуть сортировку по дате в выбранном направлении
        """
        return SortSpec[EntrySortField](field=EntrySortField.ENTRY_DATE, direction=self.direction)


class ReadPhoto(BaseObject):
    """
    Метаданные фотографии и адрес её содержимого
    """

    model_config = ConfigDict(from_attributes=True)

    content_type: str
    size: int
    caption: str | None
    position: int
    created_at: datetime

    @computed_field
    @property
    def content_url(self) -> str:
        """
        Путь загрузки файла фотографии
        """
        return f"/diary/photos/{self.id_}/content"


class ReadEntry(BaseObject):
    """
    Запись дневника с фотографиями
    """

    model_config = ConfigDict(from_attributes=True)

    entry_date: date
    title: str | None
    text: str | None
    photos: list[ReadPhoto]
    created_at: datetime
    updated_at: datetime


class EntryPage(BaseModel):
    """
    Страница записей и курсор следующей страницы
    """

    items: list[ReadEntry]
    next_cursor: str | None


class PhotoSlot(BaseModel):
    """
    Метаданные новой фотографии для сохранения в базе
    """

    id_: UUID
    entry_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
