"""
Публичный контракт чтения задач Битрикс24
"""

from enum import StrEnum
from typing import Annotated, Any, Final, Self

from pydantic import (
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    Field,
    field_validator,
    model_validator,
)

from services.common.constant.enums import SortDirection

# Статусы задач Битрикс24: 2 — ждёт выполнения, 3 — выполняется, 4 — ждёт контроля,
# 5 — завершена, 6 — отложена, 7 — отклонена
MIN_TASK_STATUS: Final = 1
MAX_TASK_STATUS: Final = 7

TaskStatus = Annotated[int, Field(ge=MIN_TASK_STATUS, le=MAX_TASK_STATUS)]


def _empty_as_none(value: Any) -> Any:
    """
    Превращает пустые значения Битрикс24 (пустой список, «0», пустую строку) в None
    """
    return None if value in ([], {}, "", "0", 0) else value


class TaskRole(StrEnum):
    """
    Роль владельца вебхука в задаче
    """

    RESPONSIBLE = "responsible"
    ACCOMPLICE = "accomplice"
    AUDITOR = "auditor"
    CREATOR = "creator"


class TaskSortField(StrEnum):
    """
    Поля сортировки списка задач
    """

    ID = "id"
    DEADLINE = "deadline"
    PRIORITY = "priority"
    CHANGED = "changed"


class TaskQuery(BaseModel):
    """
    Фильтры роли, статуса, проекта и срока, сортировка и смещение страницы задач
    """

    # True — только задачи со сроком
    has_deadline: bool = False
    deadline_from: AwareDatetime | None = None
    deadline_to: AwareDatetime | None = None
    role: TaskRole = TaskRole.RESPONSIBLE
    status: list[TaskStatus] = Field(default_factory=list, max_length=MAX_TASK_STATUS)
    group_id: int | None = Field(None, ge=0)
    sort_by: TaskSortField = TaskSortField.ID
    direction: SortDirection = SortDirection.ASC
    start: int = Field(0, ge=0)

    @model_validator(mode="after")
    def validate_deadlines(self) -> Self:
        """
        Проверяет порядок границ диапазона сроков
        """
        if self.deadline_from and self.deadline_to and self.deadline_from > self.deadline_to:
            raise ValueError("deadline_from должен быть не позже deadline_to")
        return self


class BitrixRef(BaseModel):
    """
    Ссылка на пользователя или проект Битрикс24 с отображаемым именем
    """

    id: int = Field(gt=0)
    name: str = ""


def _ref_or_none(value: object) -> object:
    """
    Пустая ссылка или ссылка с id 0 означает отсутствие пользователя или проекта
    """
    if isinstance(value, dict) and _empty_as_none(value.get("id")) is None:
        return None
    return _empty_as_none(value)


OptionalRef = Annotated[BitrixRef | None, BeforeValidator(_ref_or_none)]
OptionalId = Annotated[int | None, BeforeValidator(_empty_as_none)]


def _tag_titles(value: Any) -> list[str]:
    """
    Достаёт названия тегов из ответа Битрикс24: словаря {id: {title}} или списка
    """
    if not value:
        return []
    items = value.values() if isinstance(value, dict) else value
    titles = (item.get("title") if isinstance(item, dict) else item for item in items)
    return sorted({str(title).strip() for title in titles if title and str(title).strip()})


class BitrixTask(BaseModel):
    """
    Карточка задачи с ответственным, сроком, приоритетом, проектом и состоянием
    """

    id: int = Field(gt=0)
    title: str
    description: str | None = None
    status: int | None = None
    priority: int | None = None
    deadline: Annotated[AwareDatetime | None, BeforeValidator(_empty_as_none)] = None
    created_at: Annotated[AwareDatetime | None, BeforeValidator(_empty_as_none)] = Field(
        None, validation_alias="createdDate"
    )
    changed_at: Annotated[AwareDatetime | None, BeforeValidator(_empty_as_none)] = Field(
        None, validation_alias="changedDate"
    )
    created_by: int | None = Field(None, validation_alias="createdBy")
    responsible_id: int | None = Field(None, validation_alias="responsibleId")
    group_id: OptionalId = Field(None, validation_alias="groupId")
    group: OptionalRef = None
    creator: OptionalRef = None
    responsible: OptionalRef = None
    # Названия тегов: идентификаторы у каждого проекта свои, поэтому фильтр идёт по названию
    tags: Annotated[list[str], BeforeValidator(_tag_titles)] = Field(default_factory=list)
    # Чат задачи нового формата, где лежат комментарии; в ответ API не попадает
    chat_id: OptionalId = Field(None, validation_alias="chatId", exclude=True)


class BitrixTaskPage(BaseModel):
    """
    Страница задач и смещение для следующего запроса
    """

    items: list[BitrixTask]
    next_start: int | None = Field(None, ge=0)


class BitrixGroupSummary(BaseModel):
    """
    Проект Битрикс24 и число его задач в выборке; id None — задачи без проекта
    """

    id: int | None
    name: str
    count: int


class BitrixTaskBoard(BaseModel):
    """
    Все задачи выборки, разложенные по проектам, и признак обрезки по лимиту
    """

    items: list[BitrixTask]
    groups: list[BitrixGroupSummary]
    truncated: bool


# Роли sonet_group: A — владелец, E — модератор, K — участник; Z — заявка или приглашение
MEMBER_ROLES: Final = frozenset({"A", "E", "K"})


class BitrixGroup(BaseModel):
    """
    Проект (рабочая группа) Битрикс24, где состоит владелец вебхука
    """

    id: int = Field(gt=0, validation_alias="GROUP_ID")
    name: str = Field(validation_alias="GROUP_NAME")
    role: str = Field("", validation_alias="ROLE", exclude=True)

    @property
    def is_member(self) -> bool:
        """
        Участие подтверждено: владелец, модератор или участник, а не заявка
        """
        return not self.role or self.role in MEMBER_ROLES


class BitrixGroupList(BaseModel):
    """
    Список проектов Битрикс24 владельца вебхука
    """

    items: list[BitrixGroup]


class BitrixComment(BaseModel):
    """
    Комментарий к задаче Битрикс24
    """

    id: int = Field(gt=0, validation_alias="ID")
    author_id: OptionalId = Field(None, validation_alias="AUTHOR_ID")
    author_name: str = Field("", validation_alias="AUTHOR_NAME")
    created_at: Annotated[AwareDatetime | None, BeforeValidator(_empty_as_none)] = Field(
        None, validation_alias="POST_DATE"
    )
    text: str = Field("", validation_alias="POST_MESSAGE")

    @field_validator("author_name", "text", mode="before")
    @classmethod
    def none_as_empty(cls, value: Any) -> Any:
        """
        Заменяет отсутствующий текст пустой строкой
        """
        return "" if value is None else value


class BitrixCommentList(BaseModel):
    """
    Комментарии задачи в порядке публикации
    """

    items: list[BitrixComment]
