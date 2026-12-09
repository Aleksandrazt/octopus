"""
Сервис дневника
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.uploads import upload_chunks, upload_error_response
from services.diary.config import DiaryConfig
from services.diary.contracts import Entries, Photos
from services.diary.db.repository import EntryRepository, PhotoRepository
from services.diary.schema.entry import (
    Caption,
    CreateEntry,
    EntryListQuery,
    EntryPage,
    ReadEntry,
    UpdateEntry,
    UpdatePhoto,
)
from services.diary.service import DiaryService, EntryNotFoundError

ENTRY_NOT_FOUND: Final = "Запись дневника не найдена"
PHOTO_NOT_FOUND: Final = "Фотография не найдена"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис дневника и освободить пул соединений при остановке
    """
    config = DiaryConfig.from_env()
    engine = DatabaseEngine(database_url())
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    app.state.diary_service = DiaryService(
        engine,
        cast(Callable[[AsyncSession], Entries], EntryRepository),
        cast(Callable[[AsyncSession], Photos], PhotoRepository),
        LocalFileStorage(config.files_dir),
        config.max_photo_bytes,
    )
    try:
        yield
    finally:
        await engine.dispose()


get_diary_service = state_dependency("diary_service", DiaryService)
DiaryDependency = Annotated[DiaryService, Depends(get_diary_service)]

entries = APIRouter(prefix="/diary/entries", tags=["Diary"])
photos = APIRouter(prefix="/diary/photos", tags=["Diary"])


def not_found(detail: str) -> HTTPException:
    """
    Формирует ответ об отсутствующем объекте дневника
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


@entries.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreateEntry, service: DiaryDependency) -> CreatedRecord:
    """
    Создать запись за выбранную дату
    """
    return CreatedRecord(id=await service.create(record))


@entries.get("")
async def history(query: Annotated[EntryListQuery, Query()], service: DiaryDependency) -> EntryPage:
    """
    Получить записи по датам, по умолчанию новые первыми
    """
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    return EntryPage(
        items=[ReadEntry.model_validate(entry) for entry in page.items],
        next_cursor=page.next_cursor,
    )


@entries.post("/bulk-delete")
async def delete_many(ids: list[UUID], service: DiaryDependency) -> DeletedRecords:
    """
    Удалить записи вместе с фотографиями
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@entries.get("/{entry_id}")
async def read(entry_id: UUID, service: DiaryDependency) -> ReadEntry:
    """
    Прочитать запись с фотографиями
    """
    entry = await service.get(entry_id)
    if entry is None:
        raise not_found(ENTRY_NOT_FOUND)
    return ReadEntry.model_validate(entry)


@entries.patch("/{entry_id}")
async def update(entry_id: UUID, record: UpdateEntry, service: DiaryDependency) -> OperationStatus:
    """
    Изменить дату, заголовок или текст записи
    """
    if not await service.update(entry_id, record):
        raise not_found(ENTRY_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@entries.post("/{entry_id}/photos", status_code=HTTPStatus.CREATED)
async def add_photo(
    entry_id: UUID,
    file: Annotated[UploadFile, File()],
    service: DiaryDependency,
    caption: Annotated[Caption | None, Form()] = None,
) -> CreatedRecord:
    """
    Прикрепить фотографию в конец записи
    """
    try:
        photo_id = await service.add_photo(entry_id, upload_chunks(file), caption)
    except EntryNotFoundError:
        raise not_found(ENTRY_NOT_FOUND) from None
    return CreatedRecord(id=photo_id)


@photos.get("/{photo_id}/content")
async def photo_content(photo_id: UUID, service: DiaryDependency) -> FileResponse:
    """
    Отдать файл фотографии
    """
    content = await service.photo_content(photo_id)
    if content is None:
        raise not_found(PHOTO_NOT_FOUND)
    return FileResponse(content.path, media_type=content.content_type)


@photos.patch("/{photo_id}")
async def update_photo(
    photo_id: UUID, record: UpdatePhoto, service: DiaryDependency
) -> OperationStatus:
    """
    Изменить подпись или место фотографии
    """
    if not await service.update_photo(photo_id, record):
        raise not_found(PHOTO_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@photos.delete("/{photo_id}")
async def delete_photo(photo_id: UUID, service: DiaryDependency) -> OperationStatus:
    """
    Удалить фотографию
    """
    if not await service.delete_photo(photo_id):
        raise not_found(PHOTO_NOT_FOUND)
    return OperationStatus(status=Status.OK)


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(UploadError, upload_error_response)
app.include_router(health_router(Service.DIARY))
app.include_router(entries)
app.include_router(photos)
