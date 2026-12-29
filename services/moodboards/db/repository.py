"""
Операции с папками и мудбордами в PostgreSQL
"""

from typing import Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.ordering import next_position, place, split_position
from services.common.db.repository import Repository
from services.common.db.search import contains_text
from services.moodboards.models.board import Board, Folder
from services.moodboards.schema.board import BoardFilter, StoredBoard, UpdateBoard
from services.moodboards.schema.folder import StoredFolder, UpdateFolder

# Ключ блокировки порядка мудбордов в общей базе стенда
ORDER_LOCK_KEY: Final = 7_306_151_229
FOLDER_ID: Final = "folder_id"


class PostgresOrderLock:
    """
    Одна блокировка на все правки порядка

    Список «Без папки» не имеет строки-владельца, которую можно заблокировать, а перенос
    мудборда меняет сразу два списка. Общая блокировка ставит такие правки в очередь.
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать блокировку к сессии
        """
        self._session = session

    async def acquire(self) -> None:
        """
        Дождаться очереди; блокировка снимается с концом транзакции
        """
        await self._session.execute(select(func.pg_advisory_xact_lock(ORDER_LOCK_KEY)))


def in_folder(folder_id: UUID | None) -> Select[tuple[Board]]:
    """
    Мудборды папки по порядку; None — список «Без папки»
    """
    return (
        select(Board)
        .where(Board.folder_id.is_not_distinct_from(folder_id))
        .order_by(Board.position, Board.created_at)
    )


class BoardRepository(Repository[Board, UUID, StoredBoard, UpdateBoard, BoardFilter]):
    """
    Репозиторий мудбордов
    """

    table = Board

    async def with_sha256(self, sha256: str) -> UUID | None:
        """
        Самый ранний мудборд с таким же хешем файла
        """
        statement = (
            select(Board.id_).where(Board.sha256 == sha256).order_by(Board.created_at).limit(1)
        )
        return await self._session.scalar(statement)

    async def next_position(self, folder_id: UUID | None) -> int:
        """
        Место для нового мудборда в конце папки
        """
        last = select(func.max(Board.position)).where(
            Board.folder_id.is_not_distinct_from(folder_id)
        )
        return await next_position(self._session, last)

    async def unfile(self, folder_id: UUID) -> None:
        """
        Перенести мудборды папки в конец списка «Без папки», сохраняя порядок
        """
        start = await self.next_position(None)
        boards = list(await self._session.scalars(in_folder(folder_id)))
        for position, board in enumerate(boards, start):
            board.folder_id = None
            board.position = position
        await self._session.flush()

    async def counts(self) -> tuple[int, int]:
        """
        Число всех мудбордов и мудбордов без папки
        """
        statement = select(
            func.count(), func.count().filter(Board.folder_id.is_(None))
        ).select_from(Board)
        total, unfiled = (await self._session.execute(statement)).one()
        return total, unfiled

    @override
    async def update(self, record_id: UUID, record: UpdateBoard) -> Board | None:
        """
        Изменить мудборд; переезд в другую папку без position ставит его в её конец

        Вызывающий держит блокировку порядка.
        """
        entity = await self._session.get(Board, record_id, with_for_update=True)
        if entity is None:
            return None
        values, index = split_position(record)
        target = values.get(FOLDER_ID, entity.folder_id)
        if target != entity.folder_id and index is None:
            values["position"] = await self.next_position(target)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            await place(self._session, in_folder(target), entity, index)
        await self._session.flush()
        return entity

    @override
    def _apply_filters(self, statement: Select[Board], filters: BoardFilter) -> Select[Board]:
        """
        Добавить фильтры по папке, позиции трекера и тексту
        """
        conditions = [
            Board.folder_id == filters.folder_id if filters.folder_id is not None else None,
            Board.folder_id.is_(None) if filters.unfiled else None,
            (
                Board.tracker_item_id == filters.tracker_item_id
                if filters.tracker_item_id is not None
                else None
            ),
            contains_text((Board.title, Board.notes), filters.search) if filters.search else None,
        ]
        return statement.where(*(condition for condition in conditions if condition is not None))


class FolderRepository(Repository[Folder, UUID, StoredFolder, UpdateFolder, BaseModel]):
    """
    Репозиторий папок
    """

    table = Folder

    async def next_position(self) -> int:
        """
        Место для новой папки в конце списка
        """
        return await next_position(self._session, select(func.max(Folder.position)))

    async def summaries(self) -> list[tuple[Folder, int, UUID | None]]:
        """
        Папки по порядку с числом мудбордов и первым мудбордом — обложкой
        """
        boards = select(func.count()).where(Board.folder_id == Folder.id_)
        cover = (
            select(Board.id_)
            .where(Board.folder_id == Folder.id_)
            .order_by(Board.position, Board.created_at)
            .limit(1)
        )
        statement = select(Folder, boards.scalar_subquery(), cover.scalar_subquery()).order_by(
            Folder.position, Folder.created_at
        )
        return [
            (folder, total, first)
            for folder, total, first in await self._session.execute(statement)
        ]

    @override
    async def update(self, record_id: UUID, record: UpdateFolder) -> Folder | None:
        """
        Изменить папку; переданная position ставит её на это место среди остальных

        Вызывающий держит блокировку порядка.
        """
        entity = await self._session.get(Folder, record_id, with_for_update=True)
        if entity is None:
            return None
        values, index = split_position(record)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            siblings = select(Folder).order_by(Folder.position, Folder.created_at)
            await place(self._session, siblings, entity, index)
        await self._session.flush()
        return entity
