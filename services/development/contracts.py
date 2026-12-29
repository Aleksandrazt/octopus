"""
Контракты хранения проектов и чтения задач Битрикс24, нужные сценариям Development
"""

from collections.abc import Sequence
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.development.bitrix_models import (
    BitrixComment,
    BitrixGroup,
    BitrixTask,
    FileContent,
    PlanStage,
    TaskPage,
)
from services.development.enums import TaskQueue
from services.development.schema.bitrix import TaskQuery
from services.development.schema.project import (
    BitrixGroupLink,
    CreateProject,
    ProjectFilter,
    UpdateProject,
)


class BitrixGroupData(Protocol):
    """
    Связь проекта с проектом Битрикс24 независимо от способа хранения
    """

    group_id: int
    group_name: str


class ProjectData(Protocol):
    """
    Поля проекта независимо от способа хранения
    """

    id_: UUID
    name: str
    local_path: str
    description: str | None
    repository: str | None
    default_branch: str
    bitrix_groups: Sequence[BitrixGroupData]
    created_at: datetime
    updated_at: datetime


class Projects(CrudStore[ProjectData, CreateProject, UpdateProject, ProjectFilter], Protocol):
    """
    Операции хранения для сценариев Development
    """

    async def replace_bitrix_groups(self, project_id: UUID, groups: list[BitrixGroupLink]) -> bool:
        """
        Заменяет связи проекта с проектами Битрикс24 и сообщает, найден ли проект
        """
        ...


class TaskMarkData(Protocol):
    """
    Отметка очерёдности задачи независимо от способа хранения
    """

    task_id: int
    queue: str
    updated_at: datetime


class TaskMarks(Protocol):
    """
    Хранение своих отметок очерёдности задач
    """

    async def all(self) -> Sequence[TaskMarkData]:
        """
        Читает все отметки
        """
        ...

    async def put(self, task_id: int, queue: TaskQueue) -> None:
        """
        Ставит отметку задаче или заменяет прежнюю
        """
        ...

    async def remove(self, task_id: int) -> None:
        """
        Снимает отметку, если она была
        """
        ...


class TaskDayData(Protocol):
    """
    День работы над задачей независимо от способа хранения
    """

    task_id: int
    day: date
    updated_at: datetime


class TaskDays(Protocol):
    """
    Хранение своей раскладки задач по дням
    """

    async def all(self) -> Sequence[TaskDayData]:
        """
        Читает всю раскладку
        """
        ...

    async def put(self, task_id: int, day: date) -> None:
        """
        Ставит задачу на день или переносит её
        """
        ...

    async def remove(self, task_id: int) -> None:
        """
        Убирает задачу из раскладки, если она там была
        """
        ...


class BitrixTasks(Protocol):
    """
    Чтение задач, комментариев и проектов Битрикс24 от имени владельца вебхука
    """

    async def fetch_page(self, query: TaskQuery) -> TaskPage:
        """
        Читает страницу задач с фильтрами и сортировкой
        """
        ...

    async def owner_id(self) -> int:
        """
        Возвращает ID владельца вебхука
        """
        ...

    async def plan_stages(self) -> list[PlanStage]:
        """
        Читает колонки личного плана
        """
        ...

    async def plan_page(self, stage_id: int, start: int) -> TaskPage:
        """
        Читает страницу незавершённых задач колонки личного плана
        """
        ...

    async def get(self, task_id: int) -> BitrixTask:
        """
        Читает карточку задачи
        """
        ...

    async def comments(self, task_id: int) -> list[BitrixComment]:
        """
        Читает комментарии задачи в порядке публикации
        """
        ...

    async def file(self, file_id: int) -> FileContent:
        """
        Открывает файл, приложенный к комментарию
        """
        ...

    async def groups(self) -> list[BitrixGroup]:
        """
        Читает проекты владельца вебхука вместе с заявками и приглашениями
        """
        ...
