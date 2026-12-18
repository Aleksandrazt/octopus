"""
Сервис трекера фильмов, сериалов, игр и книг
"""

import asyncio
import logging
from collections.abc import AsyncGenerator, Callable, Coroutine
from contextlib import AsyncExitStack, asynccontextmanager, suppress
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

import httpx
from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.diary.client import (
    DIARY_HTTP_TIMEOUT,
    DiaryEntryGoneError,
    DiaryUnavailableError,
    HttpDiary,
)
from services.common.errors import bad_request_response
from services.common.files import FileTooLargeError, LocalFileStorage, UploadError, UploadRules
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.uploads import UPLOAD_CHUNK_BYTES, upload_chunks, upload_error_response
from services.tracker.config import TrackerConfig
from services.tracker.contracts import Images, Items, MediaStore, Quotes
from services.tracker.db.repository import (
    ImageRepository,
    ItemRepository,
    MediaRepository,
    QuoteRepository,
)
from services.tracker.diary_sync import DiaryWriter, ItemNotCompletedError, QuoteNotFoundError
from services.tracker.ffmpeg import FfmpegTools
from services.tracker.livelib import parse_read_shelf
from services.tracker.media_formats import media_rules
from services.tracker.media_service import (
    FileContent,
    MediaNotFoundError,
    MediaPreparer,
    MediaService,
    UnknownTrackError,
)
from services.tracker.publication_sync import PostDrafter
from services.tracker.publications_client import (
    PUBLICATIONS_HTTP_TIMEOUT,
    HttpPublications,
    PublicationsUnavailableError,
)
from services.tracker.quote_service import QuoteService
from services.tracker.schema.item import (
    Caption,
    CreateItem,
    CreateQuote,
    ForgottenDiaryEntries,
    ForgottenPublications,
    ImportResult,
    ItemListQuery,
    ItemPage,
    ReadItem,
    TopCreator,
    TopCreatorsQuery,
    TrackerFeatures,
    UpdateImage,
    UpdateItem,
    UpdateQuote,
)
from services.tracker.schema.media import AddedImage, AddedMedia, ReadMedia, UpdateMedia
from services.tracker.service import ItemNotFoundError, TrackerService

logger = logging.getLogger(__name__)

ITEM_NOT_FOUND: Final = "Позиция трекера не найдена"
IMAGE_NOT_FOUND: Final = "Изображение не найдено"
QUOTE_NOT_FOUND: Final = "Цитата не найдена"
MEDIA_NOT_FOUND: Final = "Файл не найден"
SUBTITLES_NOT_FOUND: Final = "Субтитры не найдены"
MAX_FILE_NAME_QUERY: Final = 1000
NO_BOOKS: Final = "В файле нет книг полки LiveLib"
DIARY_DISABLED: Final = "Дневник не подключён к трекеру"
DIARY_UNAVAILABLE: Final = "Дневник сейчас недоступен, попробуй позже"
NOT_COMPLETED: Final = "В дневник можно добавить только завершённое"
PUBLICATIONS_DISABLED: Final = "Публикации не подключены к трекеру"
PUBLICATIONS_UNAVAILABLE: Final = "Публикации сейчас недоступны, попробуй позже"


async def fill_missing_sha256(service: TrackerService) -> None:
    """
    Досчитать хеши кадров, загруженных до проверки дублей, и записать итог в журнал
    """
    try:
        filled = await service.fill_missing_sha256()
    except Exception:
        logger.exception("Не удалось досчитать хеши кадров трекера")
        return
    if filled:
        logger.info("Посчитаны хеши кадров трекера: %s", filled)


async def stop(tasks: list[asyncio.Task[None]]) -> None:
    """
    Остановить фоновые задачи сервиса
    """
    for task in tasks:
        task.cancel()
    for task in tasks:
        with suppress(asyncio.CancelledError):
            await task


def background(coroutines: list[Coroutine[None, None, None]]) -> list[asyncio.Task[None]]:
    """
    Запустить фоновые задачи сервиса
    """
    return [asyncio.create_task(coroutine) for coroutine in coroutines]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы трекера, подготовку видео, запись в дневник и освободить ресурсы
    """
    config = TrackerConfig.from_env()
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(config.files_dir)
    media_files = LocalFileStorage(config.media_dir)
    tools = FfmpegTools(config.ffprobe, config.ffmpeg)
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    items_factory = cast(Callable[[AsyncSession], Items], ItemRepository)
    quotes_factory = cast(Callable[[AsyncSession], Quotes], QuoteRepository)
    media_factory = cast(Callable[[AsyncSession], MediaStore], MediaRepository)
    app.state.tracker_service = TrackerService(
        engine,
        items_factory,
        cast(Callable[[AsyncSession], Images], ImageRepository),
        files,
        UploadRules.images(config.max_image_bytes),
        media_factory,
        media_files,
    )
    preparer = MediaPreparer(engine, media_factory, media_files, tools)
    app.state.media_preparer = preparer
    app.state.media_service = MediaService(
        engine,
        items_factory,
        media_factory,
        media_files,
        media_rules(config.max_video_bytes, config.max_document_bytes),
        tools,
        preparer.wake,
    )
    app.state.quote_service = QuoteService(engine, items_factory, quotes_factory)
    app.state.max_import_bytes = config.max_import_bytes
    app.state.diary_writer = None
    app.state.post_drafter = None
    async with AsyncExitStack() as stack:
        if config.diary_url:
            http = await stack.enter_async_context(httpx.AsyncClient(timeout=DIARY_HTTP_TIMEOUT))
            diary = HttpDiary(http, config.diary_url)
            app.state.diary_writer = DiaryWriter(
                engine, items_factory, quotes_factory, diary, files
            )
        if config.publications_url:
            http = await stack.enter_async_context(
                httpx.AsyncClient(timeout=PUBLICATIONS_HTTP_TIMEOUT)
            )
            publications = HttpPublications(http, config.publications_url)
            app.state.post_drafter = PostDrafter(engine, items_factory, publications, files)
        # Хеши старых кадров и подготовка видео идут в фоне и не задерживают запуск
        tasks = background([fill_missing_sha256(app.state.tracker_service), preparer.run()])
        try:
            yield
        finally:
            await stop(tasks)
            await engine.dispose()


def get_diary_writer(request: Request) -> DiaryWriter | None:
    """
    Запись в дневник, если Diary подключён
    """
    return request.app.state.diary_writer


def get_post_drafter(request: Request) -> PostDrafter | None:
    """
    Заготовки постов, если Publications подключён
    """
    return request.app.state.post_drafter


get_tracker_service = state_dependency("tracker_service", TrackerService)
TrackerDependency = Annotated[TrackerService, Depends(get_tracker_service)]
QuoteDependency = Annotated[QuoteService, Depends(state_dependency("quote_service", QuoteService))]
MediaDependency = Annotated[MediaService, Depends(state_dependency("media_service", MediaService))]
DiaryWriterDependency = Annotated[DiaryWriter | None, Depends(get_diary_writer)]
PostDrafterDependency = Annotated[PostDrafter | None, Depends(get_post_drafter)]
get_max_import_bytes = state_dependency("max_import_bytes", int)
MaxImportBytes = Annotated[int, Depends(get_max_import_bytes)]

items = APIRouter(prefix="/tracker/items", tags=["Tracker"])
images = APIRouter(prefix="/tracker/images", tags=["Tracker"])
media = APIRouter(prefix="/tracker/media", tags=["Tracker"])
quotes = APIRouter(prefix="/tracker/quotes", tags=["Tracker"])
overview = APIRouter(prefix="/tracker", tags=["Tracker"])


def not_found(detail: str) -> HTTPException:
    """
    Формирует ответ об отсутствующем объекте трекера
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


async def read_limited(file: UploadFile, max_bytes: int) -> bytes:
    """
    Прочитать загруженный файл целиком, не выходя за ограничение размера
    """
    content = bytearray()
    while chunk := await file.read(UPLOAD_CHUNK_BYTES):
        content.extend(chunk)
        if len(content) > max_bytes:
            raise FileTooLargeError(f"Файл больше {max_bytes} байт")
    return bytes(content)


@overview.get("/creators/top")
async def creators_top(
    query: Annotated[TopCreatorsQuery, Query()], service: TrackerDependency
) -> list[TopCreator]:
    """
    Получить авторов с наивысшей взвешенной оценкой
    """
    return await service.top_creators(query)


@overview.get("/features")
async def features(
    writer: DiaryWriterDependency, drafter: PostDrafterDependency
) -> TrackerFeatures:
    """
    Сообщить, подключены ли дневник и публикации: от этого зависят их кнопки
    """
    return TrackerFeatures(diary=writer is not None, publications=drafter is not None)


def require_drafter(drafter: PostDrafter | None) -> PostDrafter:
    """
    Вернуть заготовки постов или отказать, если Publications не подключён
    """
    if drafter is None:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_DISABLED)
    return drafter


@overview.post("/publication-links/sync")
async def sync_publication_links(drafter: PostDrafterDependency) -> ForgottenPublications:
    """
    Убрать ссылки на удалённые заготовки: после этого заготовку можно создать снова
    """
    try:
        cleared = await require_drafter(drafter).forget_deleted()
    except PublicationsUnavailableError:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_UNAVAILABLE) from None
    return ForgottenPublications(cleared=cleared)


@overview.post("/diary-links/sync")
async def sync_diary_links(writer: DiaryWriterDependency) -> ForgottenDiaryEntries:
    """
    Убрать ссылки на записи, удалённые в дневнике: после этого снова можно добавить запись
    """
    try:
        return ForgottenDiaryEntries(cleared=await require_writer(writer).forget_deleted())
    except DiaryUnavailableError:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, DIARY_UNAVAILABLE) from None


@overview.post("/import/livelib")
async def import_livelib(
    file: Annotated[UploadFile, File()], service: TrackerDependency, max_bytes: MaxImportBytes
) -> ImportResult:
    """
    Импортировать прочитанные книги из HTML-выгрузки полки LiveLib
    """
    html = (await read_limited(file, max_bytes)).decode("utf-8", errors="replace")
    books = parse_read_shelf(html)
    if not books:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, NO_BOOKS)
    return await service.import_items([book.to_item() for book in books])


@items.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreateItem, service: TrackerDependency) -> CreatedRecord:
    """
    Добавить позицию
    """
    return CreatedRecord(id=await service.create(record))


@items.get("")
async def get_list(
    query: Annotated[ItemListQuery, Query()], service: TrackerDependency
) -> ItemPage:
    """
    Получить страницу позиций с фильтрами и сортировкой
    """
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    return ItemPage(
        items=[ReadItem.model_validate(item) for item in page.items], next_cursor=page.next_cursor
    )


@items.post("/bulk-delete")
async def delete_many(ids: list[UUID], service: TrackerDependency) -> DeletedRecords:
    """
    Удалить позиции вместе с изображениями
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@items.get("/{item_id}")
async def read(item_id: UUID, service: TrackerDependency) -> ReadItem:
    """
    Прочитать позицию с изображениями
    """
    item = await service.get(item_id)
    if item is None:
        raise not_found(ITEM_NOT_FOUND)
    return ReadItem.model_validate(item)


@items.patch("/{item_id}")
async def update(item_id: UUID, record: UpdateItem, service: TrackerDependency) -> OperationStatus:
    """
    Изменить позицию
    """
    if not await service.update(item_id, record):
        raise not_found(ITEM_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@items.post("/{item_id}/diary-entry", status_code=HTTPStatus.CREATED)
async def add_to_diary(item_id: UUID, writer: DiaryWriterDependency) -> CreatedRecord:
    """
    Записать в дневник завершённую позицию; повторный вызов вернёт ту же запись
    """
    try:
        entry_id = await require_writer(writer).write(item_id)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    except ItemNotCompletedError:
        raise HTTPException(HTTPStatus.CONFLICT, NOT_COMPLETED) from None
    except (DiaryUnavailableError, DiaryEntryGoneError):
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, DIARY_UNAVAILABLE) from None
    return CreatedRecord(id=entry_id)


def require_writer(writer: DiaryWriter | None) -> DiaryWriter:
    """
    Вернуть запись в дневник или отказать, если Diary не подключён
    """
    if writer is None:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, DIARY_DISABLED)
    return writer


@items.post("/{item_id}/publication-draft", status_code=HTTPStatus.CREATED)
async def create_post_draft(item_id: UUID, drafter: PostDrafterDependency) -> CreatedRecord:
    """
    Создать заготовку поста о позиции; повторный вызов вернёт ту же заготовку
    """
    try:
        publication_id = await require_drafter(drafter).draft(item_id)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    except PublicationsUnavailableError:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_UNAVAILABLE) from None
    return CreatedRecord(id=publication_id)


@items.post("/{item_id}/images", status_code=HTTPStatus.CREATED)
async def add_image(
    item_id: UUID,
    file: Annotated[UploadFile, File()],
    service: TrackerDependency,
    response: Response,
    caption: Annotated[Caption | None, Form()] = None,
) -> AddedImage:
    """
    Прикрепить кадр, скриншот или обложку в конец позиции

    Такой же файл, уже прикреплённый к позиции, не сохраняется: ответ 200 с UUID
    имеющегося кадра и duplicate=true вместо 201.
    """
    try:
        added = await service.add_image(item_id, upload_chunks(file), caption)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    if added.duplicate:
        response.status_code = HTTPStatus.OK
    return added


@items.post("/{item_id}/media", status_code=HTTPStatus.CREATED)
async def add_media(
    item_id: UUID,
    request: Request,
    service: MediaDependency,
    response: Response,
    name: Annotated[str, Query(min_length=1, max_length=MAX_FILE_NAME_QUERY)],
) -> AddedMedia:
    """
    Прикрепить фильм, серию или книгу; тело запроса — сам файл без multipart

    Файл идёт потоком прямо в хранилище: фильмы весят гигабайты. Ответ описывает
    звуковые дорожки и субтитры, чтобы сразу выбрать основные. Такой же файл,
    уже прикреплённый к позиции, не сохраняется: ответ 200 и duplicate=true.
    """
    try:
        added = await service.add(item_id, request.stream(), name)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    if added.duplicate:
        response.status_code = HTTPStatus.OK
    return AddedMedia.model_validate(added.media).model_copy(update={"duplicate": added.duplicate})


@media.patch("/{media_id}")
async def update_media(media_id: UUID, record: UpdateMedia, service: MediaDependency) -> ReadMedia:
    """
    Изменить название, сезон и серию, основную звуковую дорожку или субтитры по умолчанию
    """
    try:
        return ReadMedia.model_validate(await service.update(media_id, record))
    except MediaNotFoundError:
        raise not_found(MEDIA_NOT_FOUND) from None
    except UnknownTrackError as error:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, str(error)) from None


@media.delete("/{media_id}")
async def delete_media(media_id: UUID, service: MediaDependency) -> OperationStatus:
    """
    Удалить файл позиции вместе с подготовленным видео и субтитрами
    """
    if not await service.delete(media_id):
        raise not_found(MEDIA_NOT_FOUND)
    return OperationStatus(status=Status.OK)


def file_response(content: FileContent | None, detail: str) -> FileResponse:
    """
    Отдать файл с поддержкой перемотки (Range) или ответить 404
    """
    if content is None:
        raise not_found(detail)
    return FileResponse(
        content.path,
        media_type=content.content_type,
        filename=content.file_name,
        content_disposition_type="inline",
    )


@media.get("/{media_id}/content")
async def media_content(media_id: UUID, service: MediaDependency) -> FileResponse:
    """
    Отдать исходный файл: книгу для чтения или фильм для скачивания
    """
    return file_response(await service.content(media_id), MEDIA_NOT_FOUND)


@media.get("/{media_id}/stream")
async def media_stream(media_id: UUID, service: MediaDependency) -> FileResponse:
    """
    Отдать видео для встроенного проигрывателя
    """
    return file_response(await service.stream(media_id), MEDIA_NOT_FOUND)


@media.get("/{media_id}/subtitles/{stream}")
async def media_subtitles(media_id: UUID, stream: int, service: MediaDependency) -> FileResponse:
    """
    Отдать текстовые субтитры дорожки в WebVTT
    """
    return file_response(await service.subtitle(media_id, stream), SUBTITLES_NOT_FOUND)


@images.get("/{image_id}/content")
async def image_content(image_id: UUID, service: TrackerDependency) -> FileResponse:
    """
    Отдать файл изображения
    """
    content = await service.image_content(image_id)
    if content is None:
        raise not_found(IMAGE_NOT_FOUND)
    return FileResponse(content.path, media_type=content.content_type)


@images.patch("/{image_id}")
async def update_image(
    image_id: UUID, record: UpdateImage, service: TrackerDependency
) -> OperationStatus:
    """
    Изменить подпись или место изображения
    """
    if not await service.update_image(image_id, record):
        raise not_found(IMAGE_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@images.delete("/{image_id}")
async def delete_image(image_id: UUID, service: TrackerDependency) -> OperationStatus:
    """
    Удалить изображение
    """
    if not await service.delete_image(image_id):
        raise not_found(IMAGE_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@items.post("/{item_id}/quotes", status_code=HTTPStatus.CREATED)
async def add_quote(item_id: UUID, record: CreateQuote, service: QuoteDependency) -> CreatedRecord:
    """
    Добавить цитату в конец списка позиции
    """
    try:
        quote_id = await service.add(item_id, record)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    return CreatedRecord(id=quote_id)


@quotes.patch("/{quote_id}")
async def update_quote(
    quote_id: UUID, record: UpdateQuote, service: QuoteDependency
) -> OperationStatus:
    """
    Изменить текст, источник или место цитаты
    """
    if not await service.update(quote_id, record):
        raise not_found(QUOTE_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@quotes.post("/{quote_id}/diary-entry", status_code=HTTPStatus.CREATED)
async def add_quote_to_diary(quote_id: UUID, writer: DiaryWriterDependency) -> CreatedRecord:
    """
    Записать цитату в дневник отдельной записью; повторный вызов вернёт ту же запись
    """
    try:
        entry_id = await require_writer(writer).write_quote(quote_id)
    except QuoteNotFoundError:
        raise not_found(QUOTE_NOT_FOUND) from None
    except (DiaryUnavailableError, DiaryEntryGoneError):
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, DIARY_UNAVAILABLE) from None
    return CreatedRecord(id=entry_id)


@quotes.delete("/{quote_id}")
async def delete_quote(quote_id: UUID, service: QuoteDependency) -> OperationStatus:
    """
    Удалить цитату
    """
    if not await service.delete(quote_id):
        raise not_found(QUOTE_NOT_FOUND)
    return OperationStatus(status=Status.OK)


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(UploadError, upload_error_response)
install_monitoring(app, Service.TRACKER)
app.include_router(health_router(Service.TRACKER))
app.include_router(items)
app.include_router(images)
app.include_router(media)
app.include_router(quotes)
app.include_router(overview)
