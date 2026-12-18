"""
Контракты хранения, нужные сценариям Roadmap
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.roadmap.schema import CreateTask, ImageSlot, UpdateTask


class TaskData(Protocol):
    """
    Поля записи независимо от способа хранения
    """

    id_: UUID
    kind: str
    area: str
    text: str
    done: bool
    updated_at: datetime


class Tasks(Protocol):
    """
    Записи, упорядоченные внутри вида и сервиса: новая встаёт последней, position переставляет
    """

    async def all(self) -> Sequence[TaskData]:
        """
        Возвращает все записи по порядку внутри сервиса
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

    async def all(self) -> Sequence[ImageData]:
        """
        Возвращает все скриншоты по записям и порядку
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


@dataclass(frozen=True, slots=True)
class RoadmapStores:
    """
    Хранилища одной транзакции командного центра
    """

    tasks: Tasks
    images: Images
