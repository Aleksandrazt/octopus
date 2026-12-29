"""
Сценарии мудбордов: загрузка картинок, папки, порядок и связь с трекером
"""

from collections.abc import AsyncIterable, Callable, Sequence
from dataclasses import dataclass
from uuid import UUID, uuid4

from pydantic import MISSING

from services.common.crud import CrudService, PageSlice
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import (
    MediaFiles,
    StoredContent,
    StoredFile,
    UploadRules,
    save_then_record,
)
from services.common.schemas.sorting import SortField, SortSpec
from services.moodboards.contracts import BoardData, Boards, FolderData, MoodboardStores
from services.moodboards.schema.board import BoardFilter, CreateBoard, StoredBoard, UpdateBoard
from services.moodboards.schema.folder import CreateFolder, StoredFolder, UpdateFolder


class FolderNotFoundError(LookupError):
    """
    Папка не найдена
    """


class DuplicateBoardError(Exception):
    """
    Такая же картинка уже сохранена другим мудбордом
    """

    def __init__(self, existing_id: UUID) -> None:
        """
        Запомнить имеющийся мудборд
        """
        super().__init__(existing_id)
        self.existing_id = existing_id


@dataclass(frozen=True, slots=True)
class AddedBoardData:
    """
    Новый мудборд или уже имеющийся с такой же картинкой
    """

    id: UUID
    duplicate: bool = False


@dataclass(frozen=True, slots=True)
class FolderSummary:
    """
    Папка с числом мудбордов и обложкой
    """

    folder: FolderData
    boards: int
    cover_board_id: UUID | None


@dataclass(frozen=True, slots=True)
class FolderOverview:
    """
    Папки по порядку, всего мудбордов и сколько без папки
    """

    total: int
    unfiled: int
    folders: Sequence[FolderSummary]


class BoardService[Session]:
    """
    Мудборды и файлы их картинок
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], MoodboardStores],
        files: MediaFiles,
        max_image_bytes: int,
    ) -> None:
        """
        Сохранить движок, фабрику хранилищ, файлы и предел размера картинки
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._crud = CrudService[Session, BoardData, StoredBoard, UpdateBoard, BoardFilter, Boards](
            engine, lambda session: stores_factory(session).boards
        )
        self._files = files
        self._max_image_bytes = max_image_bytes

    async def add(self, record: CreateBoard, chunks: AsyncIterable[bytes]) -> AddedBoardData:
        """
        Сохранить картинку мудбордом в конец папки

        Та же картинка второй раз не сохраняется: возвращается имеющийся мудборд без
        изменений. Поэтому прерванный перенос из дневника можно спокойно повторить.
        """
        board_id = uuid4()

        async def save(stored: StoredFile) -> None:
            """
            Записать метаданные, если папка есть, а картинки ещё нет
            """
            async with self._stores() as stores:
                await stores.order.acquire()
                if existing := await stores.boards.with_sha256(stored.sha256):
                    raise DuplicateBoardError(existing)
                await require_folder(stores, record.folder_id)
                await stores.boards.create(
                    StoredBoard(
                        **record.model_dump(),
                        id_=board_id,
                        position=await stores.boards.next_position(record.folder_id),
                        content_type=stored.content_type,
                        size=stored.size,
                        sha256=stored.sha256,
                    )
                )

        # Исключение из save удаляет только что сохранённый файл: дубль не занимает место
        rules = UploadRules.images(self._max_image_bytes)
        try:
            await save_then_record(self._files, str(board_id), chunks, rules, save)
        except DuplicateBoardError as duplicate:
            return AddedBoardData(duplicate.existing_id, duplicate=True)
        return AddedBoardData(board_id)

    async def get(self, board_id: UUID) -> BoardData | None:
        """
        Прочитать мудборд
        """
        return await self._crud.get(board_id)

    async def fetch_page(
        self,
        *,
        filters: BoardFilter | None,
        sort: SortSpec[SortField] | None,
        cursor: str | None,
        limit: int,
    ) -> PageSlice[BoardData]:
        """
        Получить страницу мудбордов и курсор продолжения
        """
        return await self._crud.fetch_page(filters=filters, sort=sort, cursor=cursor, limit=limit)

    async def update(self, board_id: UUID, record: UpdateBoard) -> bool:
        """
        Изменить мудборд и сообщить, существовал ли он
        """
        async with self._stores() as stores:
            await stores.order.acquire()
            if record.folder_id is not MISSING:
                await require_folder(stores, record.folder_id)
            return await stores.boards.update(board_id, record) is not None

    async def delete_many(self, board_ids: Sequence[UUID]) -> int:
        """
        Удалить мудборды; файлы стираются после подтверждения транзакции
        """
        deleted = await self._crud.delete_many(board_ids)
        await self._files.delete(str(board_id) for board_id in board_ids)
        return deleted

    async def content(self, board_id: UUID) -> StoredContent | None:
        """
        Найти файл картинки и его тип
        """
        board = await self.get(board_id)
        if board is None:
            return None
        return await self._files.content(str(board.id_), board.content_type)


async def require_folder(stores: MoodboardStores, folder_id: UUID | None) -> None:
    """
    Проверить, что папка есть; None — мудборд без папки
    """
    if folder_id is not None and await stores.folders.get(folder_id) is None:
        raise FolderNotFoundError(folder_id)


class FolderService[Session]:
    """
    Папки мудбордов и их порядок
    """

    def __init__(
        self, engine: Transactions[Session], stores_factory: Callable[[Session], MoodboardStores]
    ) -> None:
        """
        Сохранить движок и фабрику хранилищ
        """
        self._stores = UnitOfWork(engine, stores_factory)

    async def overview(self) -> FolderOverview:
        """
        Папки по порядку и число мудбордов
        """
        async with self._stores() as stores:
            total, unfiled = await stores.boards.counts()
            rows = await stores.folders.summaries()
        return FolderOverview(total, unfiled, [FolderSummary(*row) for row in rows])

    async def create(self, record: CreateFolder) -> UUID:
        """
        Создать папку последней в списке
        """
        async with self._stores() as stores:
            await stores.order.acquire()
            position = await stores.folders.next_position()
            folder = await stores.folders.create(
                StoredFolder(**record.model_dump(), position=position)
            )
            return folder.id_

    async def update(self, folder_id: UUID, record: UpdateFolder) -> bool:
        """
        Изменить название, описание, связь с трекером или место папки
        """
        async with self._stores() as stores:
            await stores.order.acquire()
            return await stores.folders.update(folder_id, record) is not None

    async def delete(self, folder_id: UUID) -> bool:
        """
        Удалить папку; её мудборды остаются без папки
        """
        async with self._stores() as stores:
            await stores.order.acquire()
            await stores.boards.unfile(folder_id)
            return await stores.folders.delete_many([folder_id]) > 0
