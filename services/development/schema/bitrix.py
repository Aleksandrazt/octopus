"""
Публичный контракт чтения задач Битрикс24
"""

from typing import Annotated, Final, Self

from pydantic import AwareDatetime, BaseModel, Field, model_validator

from services.common.constant.enums import SortDirection
from services.development.bitrix_models import BitrixComment, BitrixGroup, BitrixTask
from services.development.enums import TaskRole, TaskSortField

__all__ = [
    "BitrixComment",
    "BitrixCommentList",
    "BitrixGroup",
    "BitrixGroupList",
    "BitrixGroupSummary",
    "BitrixTask",
    "BitrixTaskBoard",
    "BitrixTaskPage",
    "BitrixTaskPlan",
    "TaskQuery",
    "TaskRole",
    "TaskSortField",
]

# Статусы задач Битрикс24: 2 — ждёт выполнения, 3 — выполняется, 4 — ждёт контроля,
# 5 — завершена, 6 — отложена, 7 — отклонена
MIN_TASK_STATUS: Final = 1
MAX_TASK_STATUS: Final = 7

TaskStatus = Annotated[int, Field(ge=MIN_TASK_STATUS, le=MAX_TASK_STATUS)]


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


class BitrixPlanStage(BaseModel):
    """
    Колонка личного плана с незавершёнными задачами; unplanned — ещё не разложенные
    """

    id: int
    title: str
    unplanned: bool
    items: list[BitrixTask]


class BitrixTaskPlan(BaseModel):
    """
    Личный план владельца вебхука owner_id по колонкам и признак обрезки по лимиту
    """

    owner_id: int
    stages: list[BitrixPlanStage]
    truncated: bool


class BitrixGroupList(BaseModel):
    """
    Список проектов Битрикс24 владельца вебхука
    """

    items: list[BitrixGroup]


class BitrixCommentList(BaseModel):
    """
    Комментарии задачи в порядке публикации
    """

    items: list[BitrixComment]
