"""
Мудборды: картинки по темам, папки и связь с позициями трекера
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import date
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Body, Depends, FastAPI, File, Form, Query, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.file_responses import image_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import ExceptionHandler, error_response, not_found, ok
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.uploads import upload_chunks, upload_error_response
from services.moodboards.config import MoodboardsConfig
from services.moodboards.contracts import Boards, Folders, MoodboardStores
from services.moodboards.db.repository import (
    BoardRepository,
    FolderRepository,
    PostgresOrderLock,
)
from services.moodboards.schema.board import (
    AddedBoard,
    BoardListQuery,
    BoardPage,
    CreateBoard,
    Notes,
    ReadBoard,
    Title,
    UpdateBoard,
)
from services.moodboards.schema.folder import CreateFolder, FolderList, ReadFolder, UpdateFolder
from services.moodboards.service import (
    BoardService,
    FolderNotFoundError,
    FolderService,
    FolderSummary,
)

BOARD_NOT_FOUND: Final = "Мудборд не найден"
FOLDER_NOT_FOUND: Final = "Папка не найдена"
# Сколько UUID принимает один запрос удаления
MAX_IDS_PER_REQUEST: Final = 1000
TAG: Final = "Moodboards"


def moodboard_stores(session: AsyncSession) -> MoodboardStores:
    """
    Собрать хранилища Moodboards одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах
    return MoodboardStores(
        boards=cast(Boards, BoardRepository(session)),
        folders=cast(Folders, FolderRepository(session)),
        order=PostgresOrderLock(session),
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы мудбордов и папок и освободить соединения при остановке
    """
    config = MoodboardsConfig.from_env()
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(config.files_dir)
    app.state.board_service = BoardService(engine, moodboard_stores, files, config.max_image_bytes)
    app.state.folder_service = FolderService(engine, moodboard_stores)
    try:
        yield
    finally:
        await engine.dispose()


BoardServiceDependency = Annotated[
    BoardService, Depends(state_dependency("board_service", BoardService))
]
FolderServiceDependency = Annotated[
    FolderService, Depends(state_dependency("folder_service", FolderService))
]

boards = APIRouter(prefix="/moodboards/boards", tags=[TAG])
folders = APIRouter(prefix="/moodboards/folders", tags=[TAG])


def read_folder(summary: FolderSummary) -> ReadFolder:
    """
    Папка в ответе API
    """
    folder = summary.folder
    return ReadFolder(
        id_=folder.id_,
        title=folder.title,
        description=folder.description,
        tracker_item_id=folder.tracker_item_id,
        position=folder.position,
        boards=summary.boards,
        cover_board_id=summary.cover_board_id,
        created_at=folder.created_at,
    )


@boards.get("")
async def board_list(
    query: Annotated[BoardListQuery, Query()], service: BoardServiceDependency
) -> BoardPage:
    """
    Получить страницу мудбордов с фильтрами и сортировкой
    """
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    return BoardPage(
        items=[ReadBoard.model_validate(board) for board in page.items],
        next_cursor=page.next_cursor,
    )


@boards.post("", status_code=HTTPStatus.CREATED)
async def add_board(
    file: Annotated[UploadFile, File()],
    title: Annotated[Title, Form()],
    service: BoardServiceDependency,
    response: Response,
    notes: Annotated[Notes, Form()] = "",
    folder_id: Annotated[UUID | None, Form()] = None,
    tracker_item_id: Annotated[UUID | None, Form()] = None,
    made_on: Annotated[date | None, Form()] = None,
) -> AddedBoard:
    """
    Добавить мудборд в конец папки

    Картинка, которая уже есть среди мудбордов, не сохраняется: ответ 200 с UUID
    имеющегося мудборда и duplicate=true вместо 201.
    """
    record = CreateBoard(
        title=title,
        notes=notes,
        folder_id=folder_id,
        tracker_item_id=tracker_item_id,
        made_on=made_on,
    )
    added = await service.add(record, upload_chunks(file))
    if added.duplicate:
        response.status_code = HTTPStatus.OK
    return AddedBoard(id=added.id, duplicate=added.duplicate)


@boards.post("/bulk-delete")
async def delete_boards(
    ids: Annotated[list[UUID], Body(max_length=MAX_IDS_PER_REQUEST)],
    service: BoardServiceDependency,
) -> DeletedRecords:
    """
    Удалить мудборды вместе с картинками
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@boards.get("/{board_id}")
async def read_board(board_id: UUID, service: BoardServiceDependency) -> ReadBoard:
    """
    Прочитать мудборд
    """
    board = await service.get(board_id)
    if board is None:
        raise not_found(BOARD_NOT_FOUND)
    return ReadBoard.model_validate(board)


@boards.patch("/{board_id}")
async def update_board(
    board_id: UUID, record: UpdateBoard, service: BoardServiceDependency
) -> OperationStatus:
    """
    Изменить название, заметки, папку, место или связь с трекером
    """
    if not await service.update(board_id, record):
        raise not_found(BOARD_NOT_FOUND)
    return ok()


@boards.get("/{board_id}/content")
async def board_content(board_id: UUID, service: BoardServiceDependency) -> FileResponse:
    """
    Отдать картинку мудборда
    """
    return image_response(await service.content(board_id), BOARD_NOT_FOUND)


@folders.get("")
async def folder_list(service: FolderServiceDependency) -> FolderList:
    """
    Получить папки по порядку, число всех мудбордов и мудбордов без папки
    """
    found = await service.overview()
    return FolderList(
        total=found.total,
        unfiled=found.unfiled,
        folders=[read_folder(summary) for summary in found.folders],
    )


@folders.post("", status_code=HTTPStatus.CREATED)
async def create_folder(record: CreateFolder, service: FolderServiceDependency) -> CreatedRecord:
    """
    Создать папку последней в списке
    """
    return CreatedRecord(id=await service.create(record))


@folders.patch("/{folder_id}")
async def update_folder(
    folder_id: UUID, record: UpdateFolder, service: FolderServiceDependency
) -> OperationStatus:
    """
    Изменить название, описание, связь с трекером или место папки
    """
    if not await service.update(folder_id, record):
        raise not_found(FOLDER_NOT_FOUND)
    return ok()


@folders.delete("/{folder_id}")
async def delete_folder(folder_id: UUID, service: FolderServiceDependency) -> OperationStatus:
    """
    Удалить папку; мудборды остаются без папки
    """
    if not await service.delete(folder_id):
        raise not_found(FOLDER_NOT_FOUND)
    return ok()


ERROR_HANDLERS: Final[dict[type[Exception], ExceptionHandler]] = {
    InvalidCursor: bad_request_response,
    IntegrityError: integrity_error_response,
    UploadError: upload_error_response,
    FolderNotFoundError: error_response(HTTPStatus.NOT_FOUND, FOLDER_NOT_FOUND),
}

app = FastAPI(lifespan=lifespan)
for error, handler in ERROR_HANDLERS.items():
    app.add_exception_handler(error, handler)
handle_unavailable_database(app)
install_monitoring(app, Service.MOODBOARDS)
app.include_router(health_router(Service.MOODBOARDS))
app.include_router(boards)
app.include_router(folders)
