"""
Контракты API работ личного музея и их изображений
"""

from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Final, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
)

from services.common.schemas.schema import BaseObject, FilteredQuery, SortedPagination
from services.common.schemas.sorting import SortField
from services.common.schemas.tags import Tag, unique_tags
from services.museum.enums import WorkKind
from services.museum.era import MAX_CENTURY, MIN_CENTURY
from services.museum.models.work import (
    AUTHOR_LENGTH,
    CAPTION_LENGTH,
    ERA_LENGTH,
    NOTES_LENGTH,
    PLACE_LENGTH,
    TITLE_LENGTH,
)

MAX_TAGS: Final = 20
SEARCH_LENGTH: Final = 200
FUTURE_SEEN_ON: Final = "Дата встречи с работой не может быть в будущем"
# Запас на часовые пояса: у пользователя восточнее UTC «сегодня» наступает раньше, чем у сервера
SEEN_ON_TIMEZONE_MARGIN: Final = timedelta(days=1)


def not_in_future(value: date) -> date:
    """
    Проверить, что работу увидели не позже сегодняшнего дня
    """
    if value > datetime.now(UTC).date() + SEEN_ON_TIMEZONE_MARGIN:
        raise ValueError(FUTURE_SEEN_ON)
    return value


Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
Author = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=AUTHOR_LENGTH)
]
Era = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=ERA_LENGTH)]
Place = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=PLACE_LENGTH)
]
Notes = Annotated[str, StringConstraints(max_length=NOTES_LENGTH)]
Caption = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=CAPTION_LENGTH)
]
Search = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=SEARCH_LENGTH)
]
Century = Annotated[int, Field(ge=MIN_CENTURY, le=MAX_CENTURY)]
Tags = Annotated[list[Tag], Field(max_length=MAX_TAGS), AfterValidator(unique_tags)]
SeenOn = Annotated[date, AfterValidator(not_in_future)]


class CreateWork(BaseModel):
    """
    Контракт добавления работы; изображения загружаются отдельно
    """

    title: Title
    author: Author | None = None
    kind: WorkKind = WorkKind.PAINTING
    era: Era | None = None
    seen_at: Place | None = None
    seen_on: SeenOn | None = None
    notes: Notes = ""
    tags: Tags = []


class UpdateWork(BaseModel):
    """
    Контракт изменения работы; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    title: Title | MISSING = MISSING
    kind: WorkKind | MISSING = MISSING
    notes: Notes | MISSING = MISSING
    tags: Tags | MISSING = MISSING
    author: Author | None | MISSING = MISSING
    era: Era | None | MISSING = MISSING
    seen_at: Place | None | MISSING = MISSING
    seen_on: SeenOn | None | MISSING = MISSING


class StoredWork(CreateWork):
    """
    Работа с веком, вычисленным из года или эпохи
    """

    century: int | None = None


class StoredWorkChange(UpdateWork):
    """
    Изменение работы с пересчитанным веком, если менялись год или эпоха
    """

    century: int | None | MISSING = MISSING


class WorkFilter(BaseModel):
    """
    Фильтры списка работ: по виду, автору, тегу, веку, месту, залу и тексту
    """

    kind: list[WorkKind] | None = None
    author: Author | None = None
    tag: Tag | None = None
    century: Century | None = None
    seen_at: Place | None = None
    hall_id: UUID | None = None
    search: Search | None = None


class WorkSortField(SortField):
    """
    Поля сортировки работ и типы их значений в курсоре
    """

    CREATED_AT = "created_at", cast(type, AwareDatetime)
    UPDATED_AT = "updated_at", cast(type, AwareDatetime)
    TITLE = "title", str


class WorkListQuery(WorkFilter, SortedPagination[WorkSortField], FilteredQuery[WorkFilter]):
    """
    Параметры списка работ
    """


class ImageSlot(BaseModel):
    """
    Метаданные сохранённого изображения работы
    """

    id_: UUID
    work_id: UUID
    content_type: str
    size: int
    position: int
    caption: str | None = None


class UpdateImage(BaseModel):
    """
    Изменение места или подписи изображения; место 0 делает его обложкой
    """

    position: Annotated[int, Field(ge=0)] | MISSING = MISSING
    caption: Caption | None | MISSING = MISSING


class ReadImage(BaseObject):
    """
    Чтение метаданных изображения
    """

    model_config = ConfigDict(from_attributes=True)

    content_type: str
    size: int
    position: int
    caption: str | None


class ReadWork(BaseObject):
    """
    Чтение работы с изображениями по порядку и залами, где она висит
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    author: str | None
    kind: WorkKind
    era: str | None
    century: int | None
    seen_at: str | None
    seen_on: date | None
    notes: str
    tags: list[str]
    images: list[ReadImage]
    hall_ids: list[UUID]
    created_at: datetime
    updated_at: datetime


class WorkPage(BaseModel):
    """
    Страница работ
    """

    items: list[ReadWork]
    next_cursor: str | None


class PickedWork(BaseModel):
    """
    Работа дня или случайная работа; без работ с изображениями — пусто
    """

    work: ReadWork | None


class RandomQuery(BaseModel):
    """
    Параметры случайной работы: какую не показывать повторно
    """

    exclude: UUID | None = None


class DailyQuery(BaseModel):
    """
    Параметры работы дня: день по календарю пользователя
    """

    day: date
