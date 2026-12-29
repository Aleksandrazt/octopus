"""
Контракты хранения, нужные сценариям Moodboards
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.moodboards.schema.board import BoardFilter, StoredBoard, UpdateBoard
from services.moodboards.schema.folder import StoredFolder, UpdateFolder


class BoardData(Protocol):
    """
    Поля мудборда независимо от способа хранения
    """

    id_: UUID
    title: str
    notes: str
    folder_id: UUID | None
    position: int
    tracker_item_id: UUID | None
    made_on: date | None
    content_type: str
    size: int
    created_at: datetime
    updated_at: datetime


class FolderData(Protocol):
    """
    Поля папки независимо от способа хранения
    """

    id_: UUID
    title: str
    description: str
    tracker_item_id: UUID | None
    position: int
    created_at: datetime


class Boards(CrudStore[BoardData, StoredBoard, UpdateBoard, BoardFilter], Protocol):
    """
    Операции хранения мудбордов
    """

    async def with_sha256(self, sha256: str) -> UUID | None:
        """
        Находит мудборд с такой же картинкой
        """
        ...

    async def next_position(self, folder_id: UUID | None) -> int:
        """
        Возвращает место для нового мудборда в конце папки
        """
        ...

    async def unfile(self, folder_id: UUID) -> None:
        """
        Переносит мудборды папки в конец списка «Без папки», сохраняя порядок
        """
        ...

    async def counts(self) -> tuple[int, int]:
        """
        Возвращает число всех мудбордов и мудбордов без папки
        """
        ...


class Folders(Protocol):
    """
    Операции хранения папок
    """

    async def create(self, record: StoredFolder) -> FolderData:
        """
        Сохраняет папку
        """
        ...

    async def get(self, record_id: UUID) -> FolderData | None:
        """
        Читает папку
        """
        ...

    async def update(self, record_id: UUID, record: UpdateFolder) -> FolderData | None:
        """
        Меняет поля или место папки
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет папки
        """
        ...

    async def next_position(self) -> int:
        """
        Возвращает место для новой папки
        """
        ...

    async def summaries(self) -> list[tuple[FolderData, int, UUID | None]]:
        """
        Возвращает папки по порядку с числом мудбордов и первым мудбордом
        """
        ...


class OrderLock(Protocol):
    """
    Очередь правок, от которых зависят порядок, папки и поиск одинаковых картинок
    """

    async def acquire(self) -> None:
        """
        Ждёт своей очереди и держит её до конца транзакции
        """
        ...


@dataclass(frozen=True, slots=True)
class MoodboardStores:
    """
    Хранилища Moodboards одной транзакции
    """

    boards: Boards
    folders: Folders
    order: OrderLock
