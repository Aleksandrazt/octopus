"""
Контракты хранения, нужные сценариям Museum
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.museum.enums import WorkKind
from services.museum.schema.hall import HallFilter, StoredHall, UpdateHall, UpdateHangedWork
from services.museum.schema.work import (
    ImageSlot,
    StoredWork,
    StoredWorkChange,
    UpdateImage,
    WorkFilter,
)

type GroupRow = tuple[Any, int, UUID | None]


class ImageData(Protocol):
    """
    Метаданные изображения работы независимо от способа хранения
    """

    id_: UUID
    work_id: UUID
    content_type: str
    size: int
    position: int
    caption: str | None


class WorkData(Protocol):
    """
    Поля работы независимо от способа хранения
    """

    id_: UUID
    title: str
    author: str | None
    kind: WorkKind
    era: str | None
    century: int | None
    seen_at: str | None
    seen_on: date | None
    notes: str
    tags: list[str]
    images: Sequence[ImageData]
    hall_ids: Sequence[UUID]
    created_at: datetime
    updated_at: datetime


class HallData(Protocol):
    """
    Поля зала независимо от способа хранения
    """

    id_: UUID
    title: str
    description: str
    cover_work_id: UUID | None
    position: int
    created_at: datetime


class ExhibitData(Protocol):
    """
    Место и подпись работы в зале
    """

    position: int
    caption: str | None


class Works(CrudStore[WorkData, StoredWork, StoredWorkChange, WorkFilter], Protocol):
    """
    Операции хранения работ и обзоров коллекции
    """

    async def locked(self, work_id: UUID) -> bool:
        """
        Блокирует работу до конца транзакции и сообщает, есть ли она
        """
        ...

    async def image_ids(self, work_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает изображения указанных работ
        """
        ...

    async def count(self) -> int:
        """
        Возвращает число работ
        """
        ...

    async def pictured_count(self) -> int:
        """
        Возвращает число работ с изображением
        """
        ...

    async def pictured_at(self, offset: int) -> WorkData | None:
        """
        Возвращает работу с изображением на месте offset в постоянном порядке
        """
        ...

    async def random_pictured(self, exclude: UUID | None) -> WorkData | None:
        """
        Возвращает случайную работу с изображением, по возможности не exclude
        """
        ...

    async def authors(self) -> list[GroupRow]:
        """
        Группирует работы по авторам
        """
        ...

    async def kinds(self) -> list[GroupRow]:
        """
        Группирует работы по видам
        """
        ...

    async def tags(self) -> list[GroupRow]:
        """
        Группирует работы по тегам
        """
        ...

    async def centuries(self) -> list[GroupRow]:
        """
        Группирует работы по векам
        """
        ...

    async def places(self) -> list[GroupRow]:
        """
        Группирует работы по местам, где они увидены
        """
        ...


class Images(Protocol):
    """
    Операции хранения метаданных изображений
    """

    async def create(self, record: ImageSlot) -> ImageData:
        """
        Сохраняет изображение
        """
        ...

    async def get(self, record_id: UUID) -> ImageData | None:
        """
        Читает изображение
        """
        ...

    async def update(self, record_id: UUID, record: UpdateImage) -> ImageData | None:
        """
        Меняет место или подпись изображения
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет изображения
        """
        ...

    async def next_position(self, work_id: UUID) -> int:
        """
        Возвращает место для нового изображения работы
        """
        ...


class Halls(CrudStore[HallData, StoredHall, UpdateHall, HallFilter], Protocol):
    """
    Операции хранения залов
    """

    async def next_position(self) -> int:
        """
        Возвращает место для нового зала
        """
        ...

    async def locked(self, hall_id: UUID) -> bool:
        """
        Блокирует зал до конца транзакции и сообщает, есть ли он
        """
        ...

    async def summaries(
        self, hall_id: UUID | None = None
    ) -> list[tuple[HallData, int, UUID | None]]:
        """
        Возвращает залы с числом работ и изображением-обложкой
        """
        ...


class Exhibits(Protocol):
    """
    Операции хранения развески работ по залам
    """

    async def hang(self, hall_id: UUID, work_id: UUID, caption: str | None) -> bool:
        """
        Вешает работу в конец зала и сообщает, добавлена ли она сейчас
        """
        ...

    async def update(self, hall_id: UUID, work_id: UUID, record: UpdateHangedWork) -> bool:
        """
        Меняет место или подпись работы в зале
        """
        ...

    async def remove(self, hall_id: UUID, work_id: UUID) -> bool:
        """
        Снимает работу из зала
        """
        ...

    async def exhibits(self, hall_id: UUID) -> list[tuple[ExhibitData, WorkData]]:
        """
        Возвращает работы зала по порядку развески
        """
        ...


@dataclass(frozen=True, slots=True)
class MuseumStores:
    """
    Репозитории Museum одной транзакции
    """

    works: Works
    images: Images
    halls: Halls
    exhibits: Exhibits
