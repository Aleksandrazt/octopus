"""
Контракты API записей: заметок, идей и долгосрочных планов
"""

from datetime import date, datetime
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

from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField
from services.notes.enums import GoalStatus, Horizon, NoteKind
from services.notes.models.note import BODY_LENGTH, STEP_TEXT_LENGTH, TAG_LENGTH, TITLE_LENGTH

MAX_TAGS: Final = 20
MAX_STEPS: Final = 200
SEARCH_LENGTH: Final = 200
GOAL_FIELDS: Final = ("goal_status", "horizon", "target_date")

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
Search = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=SEARCH_LENGTH)
]
Body = Annotated[str, StringConstraints(max_length=BODY_LENGTH)]
StepText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=STEP_TEXT_LENGTH)
]


def clean_tag(tag: str) -> str:
    """
    Убрать решётку в начале, как в Telegram и Obsidian: «#идеи» и «идеи» — один тег
    """
    cleaned = tag.removeprefix("#").strip()
    if not cleaned:
        raise ValueError("Тег не может быть пустым")
    return cleaned


Tag = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_lower=True, min_length=1, max_length=TAG_LENGTH),
    AfterValidator(clean_tag),
]


def unique_tags(tags: list[str]) -> list[str]:
    """
    Убрать повторы тегов, сохранив порядок ввода
    """
    return list(dict.fromkeys(tags))


Tags = Annotated[list[Tag], Field(max_length=MAX_TAGS), AfterValidator(unique_tags)]


class CreateNote(BaseModel):
    """
    Контракт создания записи; цель можно сразу создать с шагами
    """

    kind: NoteKind = NoteKind.NOTE
    title: Title | None = None
    body: Body = ""
    folder_id: UUID | None = None
    tags: Tags = []
    pinned: bool = False
    day_plan: bool = False
    goal_status: GoalStatus | None = None
    horizon: Horizon | None = None
    target_date: date | None = None
    steps: Annotated[list[StepText], Field(max_length=MAX_STEPS)] = []

    @model_validator(mode="after")
    def consistent(self) -> Self:
        """
        Потребовать текст или заголовок; поля плана принять только у цели
        """
        if self.title is None and not self.body.strip():
            raise ValueError("Напишите текст или заголовок")
        if self.kind != NoteKind.GOAL:
            if any(getattr(self, name) is not None for name in GOAL_FIELDS):
                raise ValueError("Состояние, горизонт и срок бывают только у цели")
        elif self.goal_status is None:
            self.goal_status = GoalStatus.ACTIVE
        return self


class UpdateNote(BaseModel):
    """
    Контракт изменения записи; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    kind: NoteKind | MISSING = MISSING
    body: Body | MISSING = MISSING
    tags: Tags | MISSING = MISSING
    pinned: bool | MISSING = MISSING
    archived: bool | MISSING = MISSING
    day_plan: bool | MISSING = MISSING
    title: Title | None = None
    folder_id: UUID | None = None
    goal_status: GoalStatus | None = None
    horizon: Horizon | None = None
    target_date: date | None = None


class NoteFilter(BaseModel):
    """
    Фильтры списка записей; по умолчанию архив скрыт
    """

    kind: list[NoteKind] | None = None
    folder_id: UUID | None = None
    inbox: bool = False
    tag: Tag | None = None
    pinned: bool | None = None
    archived: bool = False
    day_plan: bool | None = None
    goal_status: list[GoalStatus] | None = None
    horizon: list[Horizon] | None = None
    search: Search | None = None

    @model_validator(mode="after")
    def one_place(self) -> Self:
        """
        Запретить одновременно папку и «Входящие»: запись лежит только в одном месте
        """
        if self.inbox and self.folder_id is not None:
            raise ValueError("Выберите папку или «Входящие», но не оба")
        return self


class NoteSortField(SortField):
    """
    Поля сортировки записей и типы их значений в курсоре
    """

    CREATED_AT = "created_at", cast(type, AwareDatetime)
    UPDATED_AT = "updated_at", cast(type, AwareDatetime)


class NoteListQuery(NoteFilter, SortedPagination[NoteSortField]):
    """
    Параметры списка записей
    """

    def filters(self) -> NoteFilter:
        """
        Выделить фильтры из параметров списка
        """
        return NoteFilter.model_validate(self.model_dump(include=set(NoteFilter.model_fields)))


class ReadStep(BaseObject):
    """
    Чтение шага
    """

    model_config = ConfigDict(from_attributes=True)

    text: str
    done: bool
    day_plan: bool
    position: int


class ReadNote(BaseObject):
    """
    Чтение записи вместе с шагами по порядку
    """

    model_config = ConfigDict(from_attributes=True)

    kind: NoteKind
    title: str | None
    body: str
    folder_id: UUID | None
    tags: list[str]
    pinned: bool
    archived: bool
    day_plan: bool
    goal_status: GoalStatus | None
    horizon: Horizon | None
    target_date: date | None
    publication_id: UUID | None
    steps: list[ReadStep]
    created_at: datetime
    updated_at: datetime


class NotePage(BaseModel):
    """
    Страница записей и курсор следующей страницы
    """

    items: list[ReadNote]
    next_cursor: str | None


class TagUsage(BaseModel):
    """
    Тег и число записей с ним
    """

    name: str
    count: int


class CreateStep(BaseModel):
    """
    Контракт добавления шага в конец записи
    """

    text: StepText
    day_plan: bool = False


class UpdateStep(BaseModel):
    """
    Контракт изменения шага; position переставляет шаг на это место среди шагов записи
    """

    text: StepText | MISSING = MISSING
    done: bool | MISSING = MISSING
    day_plan: bool | MISSING = MISSING
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING


class DayPlanNote(BaseObject):
    """
    Запись, отмеченная для плана дня; title — заголовок или первая строка текста
    """

    kind: NoteKind
    title: str


class DayPlanStep(BaseObject):
    """
    Шаг, отмеченный для плана дня, и название его записи
    """

    note_id: UUID
    text: str
    note_title: str


class DayPlanPicks(BaseModel):
    """
    Всё, что отмечено для плана дня: записи и несделанные шаги
    """

    notes: list[DayPlanNote]
    steps: list[DayPlanStep]


class NotesFeatures(BaseModel):
    """
    Подключённые разделы: от них зависят кнопки записи
    """

    publications: bool


class ForgottenPublications(BaseModel):
    """
    Сколько записей потеряли ссылку на удалённую заготовку поста
    """

    cleared: int
