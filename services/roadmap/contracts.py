"""
Контракты хранения, нужные сценариям Roadmap
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.roadmap.schema import AreaTitle, CreateTask, ImageSlot, ProjectName, UpdateTask


class TaskData(Protocol):
    """
    Поля записи независимо от способа хранения
    """

    id_: UUID
    project_id: UUID | None
    kind: str
    area: str
    text: str
    done: bool
    updated_at: datetime


class TaskCount(Protocol):
    """
    Число записей одного вида в проекте
    """

    project_id: UUID
    kind: str
    total: int
    done: int


class Tasks(Protocol):
    """
    Записи, упорядоченные внутри вида и сервиса: новая встаёт последней, position переставляет
    """

    async def of_project(self, project_id: UUID | None) -> Sequence[TaskData]:
        """
        Возвращает записи проекта по порядку внутри части; None — командный центр «Осьминога»
        """
        ...

    async def open_plans(self) -> Sequence[TaskData]:
        """
        Возвращает несделанные пункты планов всех проектов по порядку внутри части
        """
        ...

    async def project_counts(self) -> Sequence[TaskCount]:
        """
        Возвращает число всех и сделанных записей каждого проекта по видам
        """
        ...

    async def get(self, record_id: UUID) -> TaskData | None:
        """
        Возвращает запись или None
        """
        ...

    async def move_area(self, project_id: UUID, source: str, target: str) -> None:
        """
        Переносит все записи части в конец другой части того же проекта
        """
        ...

    async def create(self, record: CreateTask) -> TaskData:
        """
        Создаёт запись в конце сервиса или на position
        """
        ...

    async def update(self, record_id: UUID, record: UpdateTask) -> TaskData | None:
        """
        Меняет поля и при смене сервиса или position переставляет запись
        """
        ...

    async def delete(self, record_id: UUID) -> bool:
        """
        Удаляет запись и сообщает, была ли она
        """
        ...

    async def locked(self, record_id: UUID) -> bool:
        """
        Блокирует запись до конца транзакции и сообщает, есть ли она
        """
        ...

    async def lock_project(self, project_id: UUID) -> None:
        """
        Блокирует все записи проекта до конца транзакции
        """
        ...


class ImageData(Protocol):
    """
    Скриншот записи независимо от способа хранения
    """

    id_: UUID
    task_id: UUID
    content_type: str


class Images(Protocol):
    """
    Скриншоты записей по порядку добавления
    """

    async def of_project(self, project_id: UUID | None) -> Sequence[ImageData]:
        """
        Возвращает скриншоты проекта по записям и порядку; None — командный центр «Осьминога»
        """
        ...

    async def get(self, image_id: UUID) -> ImageData | None:
        """
        Возвращает скриншот или None
        """
        ...

    async def of_task(self, task_id: UUID) -> Sequence[ImageData]:
        """
        Возвращает скриншоты одной записи
        """
        ...

    async def create(self, record: ImageSlot) -> ImageData:
        """
        Записывает скриншот на его место
        """
        ...

    async def next_position(self, task_id: UUID) -> int:
        """
        Возвращает место для нового скриншота в конце записи
        """
        ...

    async def delete(self, image_id: UUID) -> bool:
        """
        Удаляет скриншот и сообщает, был ли он
        """
        ...


class ProjectData(Protocol):
    """
    Проект независимо от способа хранения
    """

    id_: UUID
    name: str


class Projects(Protocol):
    """
    Проекты в порядке создания
    """

    async def all(self) -> Sequence[ProjectData]:
        """
        Возвращает все проекты
        """
        ...

    async def get(self, record_id: UUID) -> ProjectData | None:
        """
        Возвращает проект или None
        """
        ...

    async def create(self, record: ProjectName) -> ProjectData:
        """
        Создаёт проект
        """
        ...

    async def update(self, record_id: UUID, record: ProjectName) -> ProjectData | None:
        """
        Переименовывает проект
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет проекты вместе с записями и частями
        """
        ...


class AreaData(Protocol):
    """
    Часть проекта независимо от способа хранения
    """

    id_: UUID
    project_id: UUID
    title: str


class Areas(Protocol):
    """
    Свои части проектов по порядку
    """

    async def all(self) -> Sequence[AreaData]:
        """
        Возвращает части всех проектов по порядку внутри проекта
        """
        ...

    async def of_project(self, project_id: UUID) -> Sequence[AreaData]:
        """
        Возвращает части проекта по порядку
        """
        ...

    async def lock_owner(self, owner_id: UUID) -> bool:
        """
        Блокирует проект до конца транзакции и сообщает, есть ли он
        """
        ...

    async def append(self, project_id: UUID, title: str) -> AreaData:
        """
        Добавляет часть в конец списка
        """
        ...

    async def update(self, record_id: UUID, record: AreaTitle) -> AreaData | None:
        """
        Переименовывает часть
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет части и возвращает их число
        """
        ...


@dataclass(frozen=True, slots=True)
class RoadmapStores:
    """
    Хранилища одной транзакции командного центра
    """

    tasks: Tasks
    images: Images
    projects: Projects
    areas: Areas
