"""
Контракты API дневника
"""

from datetime import date, datetime
from enum import StrEnum
from typing import Annotated, Final, Self
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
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
from services.diary.schema.template import FieldValue, FieldValues

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Caption = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]

MAX_TAGS_PER_PHOTO: Final = 20
MAX_RANDOM_MEMORIES: Final = 20
DEFAULT_RANDOM_MEMORIES: Final = 6
MAX_TAGGED_PHOTOS: Final = 200
DEFAULT_TAGGED_PHOTOS: Final = 100

Tag = Annotated[
    str, StringConstraints(strip_whitespace=True, to_lower=True, min_length=1, max_length=50)
]


def unique_tags(tags: list[str]) -> list[str]:
    """
    Убрать повторы тегов, сохранив порядок ввода
    """
    return list(dict.fromkeys(tags))


Tags = Annotated[list[Tag], Field(max_length=MAX_TAGS_PER_PHOTO), AfterValidator(unique_tags)]


class MediaKind(StrEnum):
    """
    Вид вложения записи: фотография или видео
    """

    PHOTO = "photo"
    VIDEO = "video"

    @classmethod
    def of(cls, content_type: str) -> Self:
        """
        Определить вид вложения по MIME-типу файла
        """
        return cls(cls.VIDEO if content_type.startswith("video/") else cls.PHOTO)


def photo_content_url(photo_id: UUID) -> str:
    """
    Путь загрузки файла фотографии
    """
    return f"/diary/photos/{photo_id}/content"


class CreateEntry(BaseModel):
    """
    Контракт создания записи; без шаблона запись обычная, с шаблоном — особая
    """

    entry_date: date
    title: Title | None = None
    text: str | None = None
    template_id: UUID | None = None
    values: FieldValues = Field(default_factory=dict)


class UpdateEntry(BaseModel):
    """
    Контракт изменения записи; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    entry_date: date | MISSING = MISSING
    title: Title | None = None
    text: str | None = None
    template_id: UUID | None | MISSING = MISSING
    values: FieldValues | MISSING = MISSING

    def changes_values(self) -> bool:
        """
        Меняет ли правка шаблон или значения его полей
        """
        return bool({"template_id", "values"} & self.model_fields_set)


class UpdatePhoto(BaseModel):
    """
    Изменение подписи и места фотографии в записи
    """

    caption: Caption | None = None
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING
    tags: Tags | MISSING = MISSING


class EntryFilter(BaseModel):
    """
    Диапазон дат записей включительно и шаблон особых записей
    """

    date_from: date | None = None
    date_to: date | None = None
    template_id: UUID | None = None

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
        return EntryFilter(
            date_from=self.date_from, date_to=self.date_to, template_id=self.template_id
        )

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
    tags: list[str]
    created_at: datetime

    @computed_field
    @property
    def content_url(self) -> str:
        """
        Путь загрузки файла фотографии
        """
        return photo_content_url(self.id_)

    @computed_field
    @property
    def kind(self) -> MediaKind:
        """
        Вид вложения: фото или видео
        """
        return MediaKind.of(self.content_type)


class ReadEntry(BaseObject):
    """
    Запись дневника с фотографиями, шаблоном и значениями его полей
    """

    model_config = ConfigDict(from_attributes=True)

    entry_date: date
    title: str | None
    text: str | None
    template_id: UUID | None
    values: dict[str, FieldValue]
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
    tags: list[str]
    sha256: str | None = None


class AddedPhoto(BaseModel):
    """
    Результат загрузки: новая фотография или уже имеющаяся в этом дне такая же
    """

    id: UUID
    duplicate: bool = False


class CalendarQuery(BaseModel):
    """
    Месяц календаря дневника
    """

    year: Annotated[int, Field(ge=1, le=9999)]
    month: Annotated[int, Field(ge=1, le=12)]


class CalendarDay(BaseModel):
    """
    День календаря с записями: их число, число фото и видео и обложка из первого фото
    """

    entry_date: date
    entries: int
    photos: int
    videos: int
    cover_url: str | None


class OnThisDayQuery(BaseModel):
    """
    День, для которого ищутся записи прошлых лет; задаётся клиентом в его часовом поясе
    """

    on: date


class RandomMemoriesQuery(BaseModel):
    """
    Число случайных записей для подборки воспоминаний
    """

    limit: Annotated[int, Field(ge=1, le=MAX_RANDOM_MEMORIES)] = DEFAULT_RANDOM_MEMORIES


class TaggedPhotosQuery(BaseModel):
    """
    Тег и наибольшее число фотографий в ответе
    """

    tag: Tag
    limit: Annotated[int, Field(ge=1, le=MAX_TAGGED_PHOTOS)] = DEFAULT_TAGGED_PHOTOS


class FoundPhoto(ReadPhoto):
    """
    Фотография из поиска вместе с записью и её датой
    """

    entry_id: UUID
    entry_date: date


class TagUsage(BaseModel):
    """
    Тег и число фотографий с ним
    """

    name: str
    count: int
