"""
Сервис трекера фильмов, сериалов, игр и книг
"""

import asyncio
import logging
from collections.abc import AsyncGenerator, Callable, Coroutine, Generator
from contextlib import AsyncExitStack, asynccontextmanager, contextmanager, suppress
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

from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
from services.common.clock import today_in
from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.diary.client import (
    DIARY_HTTP_TIMEOUT,
    DiaryEntryGoneError,
    DiaryUnavailableError,
    HttpDiary,
)
from services.common.diary.delivery import DiaryDelivery
from services.common.errors import bad_request_response
from services.common.file_responses import image_response, stored_file_response
from services.common.files import LocalFileStorage, StoredContent, UploadError, UploadRules
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.publications.client import (
    PUBLICATIONS_UPLOAD_HTTP_TIMEOUT,
    HttpPublications,
)
from services.common.publications.contracts import (
    PublicationNotFoundError,
    PublicationsUnavailableError,
)
from services.common.responses import error_response, not_found, ok
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.uploads import read_limited, upload_chunks, upload_error_response
from services.tracker.achievements import ACHIEVEMENTS
from services.tracker.config import TrackerConfig
from services.tracker.contracts import (
    Images,
    Items,
    MaterialStores,
    MediaStore,
    Notes,
    Passes,
    Quotes,
)
from services.tracker.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
from services.tracker.db.repository import (
    ImageRepository,
    ItemRepository,
    MediaRepository,
    NoteRepository,
    PassRepository,
    QuoteRepository,
)
from services.tracker.diary_sync import DiaryWriter, ItemNotCompletedError, QuoteNotFoundError
from services.tracker.ffmpeg import FfmpegTools
from services.tracker.material_delivery import MaterialDelivery
from services.tracker.material_sync import MaterialSync, NotFromTrackerError
from services.tracker.media_formats import INLINE_MEDIA_TYPES, media_rules
from services.tracker.media_service import (
    MediaNotFoundError,
    MediaPreparer,
    MediaService,
    NotListenableError,
    UnknownTrackError,
)
from services.tracker.note_service import NoteService
from services.tracker.pass_service import ItemNotFinishedError, PassService
from services.tracker.publication_sync import PostDrafter
from services.tracker.quote_service import QuoteService
from services.tracker.schema.item import (
    Caption,
    CreateItem,
    CreateQuote,
    CreatorsQuery,
    ForgottenDiaryEntries,
    ImportResult,
    ItemListQuery,
    ItemPage,
    NoteBody,
    ReadItem,
    SyncedPublications,
    TopCreator,
    TopCreatorsQuery,
    TrackerFeatures,
    UpdateImage,
    UpdateItem,
    UpdateQuote,
)
from services.tracker.schema.materials import AddedMaterials, ChosenMaterials, ReadMaterials
from services.tracker.schema.media import AddedImage, AddedMedia, ReadMedia, UpdateMedia
from services.tracker.service import ItemNotFoundError, NoBooksError, TrackerService

logger = logging.getLogger(__name__)

ITEM_NOT_FOUND: Final = "Позиция трекера не найдена"
IMAGE_NOT_FOUND: Final = "Изображение не найдено"
QUOTE_NOT_FOUND: Final = "Цитата не найдена"
NOTE_NOT_FOUND: Final = "Заметка не найдена"
MEDIA_NOT_FOUND: Final = "Файл не найден"
SUBTITLES_NOT_FOUND: Final = "Субтитры не найдены"
MAX_FILE_NAME_QUERY: Final = 1000
ITEMS_PREFIX: Final = "/tracker/items"
TAG: Final = "Tracker"
DIARY_DISABLED: Final = "Дневник не подключён к трекеру"
DIARY_UNAVAILABLE: Final = "Дневник сейчас недоступен, попробуй позже"
NOT_COMPLETED: Final = "В дневник можно добавить только завершённое"
PUBLICATION_NOT_FOUND: Final = "Публикация не найдена"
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


def material_stores(session: AsyncSession) -> MaterialStores:
    """
    Собрать хранилища для переноса материалов публикации одной транзакцией
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    return MaterialStores(
        items=cast(Items, ItemRepository(session)),
        quotes=cast(Quotes, QuoteRepository(session)),
        passes=cast(Passes, PassRepository(session)),
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы трекера, подготовку видео, запись в дневник и освободить ресурсы
    """
    config = TrackerConfig.from_env()
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    files = LocalFileStorage(config.files_dir)
    media_files = LocalFileStorage(config.media_dir)
    tools = FfmpegTools(
        config.ffprobe, config.ffmpeg, config.ffprobe_seconds, config.ffmpeg_seconds
    )
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    items_factory = cast(Callable[[AsyncSession], Items], ItemRepository)
    quotes_factory = cast(Callable[[AsyncSession], Quotes], QuoteRepository)
    media_factory = cast(Callable[[AsyncSession], MediaStore], MediaRepository)
    # Даты статусов, повтора и записи дневника — по местному дню, а не по UTC контейнера
    today = today_in(config.time_zone)
    app.state.tracker_service = TrackerService(
        engine,
        items_factory,
        cast(Callable[[AsyncSession], Images], ImageRepository),
        files,
        UploadRules.images(config.max_image_bytes),
        media_factory,
        media_files,
        today,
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
        today,
    )
    app.state.quote_service = QuoteService(engine, items_factory, quotes_factory)
    app.state.note_service = NoteService(
        engine, items_factory, cast(Callable[[AsyncSession], Notes], NoteRepository)
    )
    app.state.pass_service = PassService(
        engine, items_factory, cast(Callable[[AsyncSession], Passes], PassRepository), today
    )
    app.state.max_import_bytes = config.max_import_bytes
    app.state.diary_writer = None
    app.state.post_drafter = None
    app.state.material_sync = None
    app.state.material_delivery = None
    async with AsyncExitStack() as stack:
        if config.diary_url:
            http = await stack.enter_async_context(httpx.AsyncClient(timeout=DIARY_HTTP_TIMEOUT))
            diary = HttpDiary(http, config.diary_url)
            app.state.diary_writer = DiaryWriter(
                engine,
                items_factory,
                quotes_factory,
                DiaryDelivery(diary, files),
                diary,
                today,
            )
        if config.publications_url:
            http = await stack.enter_async_context(
                httpx.AsyncClient(timeout=PUBLICATIONS_UPLOAD_HTTP_TIMEOUT)
            )
            publications = HttpPublications(http, config.publications_url)
            app.state.post_drafter = PostDrafter(engine, items_factory, publications, files)
            app.state.material_sync = MaterialSync(
                engine, material_stores, publications, app.state.tracker_service
            )
            app.state.material_delivery = MaterialDelivery(
                engine, material_stores, publications, files
            )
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


def get_material_sync(request: Request) -> MaterialSync:
    """
    Перенос материалов публикации или отказ, если Publications не подключён
    """
    sync: MaterialSync | None = request.app.state.material_sync
    if sync is None:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_DISABLED)
    return sync


def get_material_delivery(request: Request) -> MaterialDelivery:
    """
    Дополнение публикации из позиции или отказ, если Publications не подключён
    """
    delivery: MaterialDelivery | None = request.app.state.material_delivery
    if delivery is None:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_DISABLED)
    return delivery


get_tracker_service = state_dependency("tracker_service", TrackerService)
TrackerDependency = Annotated[TrackerService, Depends(get_tracker_service)]
QuoteDependency = Annotated[QuoteService, Depends(state_dependency("quote_service", QuoteService))]
NoteDependency = Annotated[NoteService, Depends(state_dependency("note_service", NoteService))]
PassDependency = Annotated[PassService, Depends(state_dependency("pass_service", PassService))]
MediaDependency = Annotated[MediaService, Depends(state_dependency("media_service", MediaService))]
DiaryWriterDependency = Annotated[DiaryWriter | None, Depends(get_diary_writer)]
PostDrafterDependency = Annotated[PostDrafter | None, Depends(get_post_drafter)]
MaterialSyncDependency = Annotated[MaterialSync, Depends(get_material_sync)]
MaterialDeliveryDependency = Annotated[MaterialDelivery, Depends(get_material_delivery)]
get_max_import_bytes = state_dependency("max_import_bytes", int)
MaxImportBytes = Annotated[int, Depends(get_max_import_bytes)]

items = APIRouter(prefix=ITEMS_PREFIX, tags=[TAG])
images = APIRouter(prefix="/tracker/images", tags=[TAG])
media = APIRouter(prefix="/tracker/media", tags=[TAG])
quotes = APIRouter(prefix="/tracker/quotes", tags=[TAG])
publications = APIRouter(prefix="/tracker/publications", tags=[TAG])
notes = APIRouter(prefix="/tracker/notes", tags=[TAG])
overview = APIRouter(prefix="/tracker", tags=[TAG])


@overview.get("/creators")
async def creators_list(
    query: Annotated[CreatorsQuery, Query()], service: TrackerDependency
) -> list[str]:
    """
    Получить всех авторов для подсказок при вводе
    """
    return await service.creators(query)


@overview.get("/creators/top")
async def creators_top(
    query: Annotated[TopCreatorsQuery, Query()], service: TrackerDependency
) -> list[TopCreator]:
    """
    Получить авторов с наивысшей взвешенной оценкой
    """
    return [TopCreator.model_validate(creator) for creator in await service.top_creators(query)]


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
async def sync_publication_links(drafter: PostDrafterDependency) -> SyncedPublications:
    """
    Убрать ссылки на удалённые заготовки и сообщить остальным вид их позиции

    После этого удалённую заготовку можно создать снова, а посты — отбирать по виду.
    """
    outcome = await require_drafter(drafter).sync()
    return SyncedPublications(cleared=outcome.cleared, retyped=outcome.retyped)


@overview.post("/diary-links/sync")
async def sync_diary_links(writer: DiaryWriterDependency) -> ForgottenDiaryEntries:
    """
    Убрать ссылки на записи, удалённые в дневнике: после этого снова можно добавить запись
    """
    return ForgottenDiaryEntries(cleared=await require_writer(writer).forget_deleted())


@overview.post("/import/livelib")
async def import_livelib(
    file: Annotated[UploadFile, File()], service: TrackerDependency, max_bytes: MaxImportBytes
) -> ImportResult:
    """
    Импортировать прочитанные книги из HTML-выгрузки полки LiveLib
    """
    outcome = await service.import_livelib(await read_limited(upload_chunks(file), max_bytes))
    return ImportResult(created=outcome.created, skipped=outcome.skipped)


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
    return AddedImage(id=added.id, duplicate=added.duplicate)


@items.post("/{item_id}/media", status_code=HTTPStatus.CREATED)
async def add_media(
    item_id: UUID,
    request: Request,
    service: MediaDependency,
    response: Response,
    name: Annotated[str, Query(min_length=1, max_length=MAX_FILE_NAME_QUERY)],
) -> AddedMedia:
    """
    Прикрепить фильм, серию, аудиофайл или книгу; тело запроса — сам файл без multipart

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


@media.post("/{media_id}/listened")
async def mark_listened(media_id: UUID, service: MediaDependency) -> OperationStatus:
    """
    Отметить аудиофайл последним прослушанным: его глава становится прогрессом позиции
    """
    try:
        await service.mark_listened(media_id)
    except MediaNotFoundError:
        raise not_found(MEDIA_NOT_FOUND) from None
    except NotListenableError as error:
        raise HTTPException(HTTPStatus.CONFLICT, str(error)) from None
    return ok()


@media.delete("/{media_id}")
async def delete_media(media_id: UUID, service: MediaDependency) -> OperationStatus:
    """
    Удалить файл позиции вместе с подготовленным видео и субтитрами
    """
    if not await service.delete(media_id):
        raise not_found(MEDIA_NOT_FOUND)
    return ok()


def file_response(content: StoredContent | None, detail: str) -> FileResponse:
    """
    Отдать файл позиции с поддержкой перемотки (Range) или ответить 404

    Видео, звук, PDF и субтитры открываются в браузере, остальные книги скачиваются.
    """
    return stored_file_response(content, detail, INLINE_MEDIA_TYPES)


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
    return image_response(await service.image_content(image_id), IMAGE_NOT_FOUND)


@images.patch("/{image_id}")
async def update_image(
    image_id: UUID, record: UpdateImage, service: TrackerDependency
) -> OperationStatus:
    """
    Изменить подпись или место изображения
    """
    if not await service.update_image(image_id, record):
        raise not_found(IMAGE_NOT_FOUND)
    return ok()


@images.delete("/{image_id}")
async def delete_image(image_id: UUID, service: TrackerDependency) -> OperationStatus:
    """
    Удалить изображение
    """
    if not await service.delete_image(image_id):
        raise not_found(IMAGE_NOT_FOUND)
    return ok()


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
    return ok()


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
    return ok()


@items.post("/{item_id}/notes", status_code=HTTPStatus.CREATED)
async def add_note(item_id: UUID, record: NoteBody, service: NoteDependency) -> CreatedRecord:
    """
    Добавить заметку к позиции
    """
    try:
        note_id = await service.add(item_id, record)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    return CreatedRecord(id=note_id)


@notes.patch("/{note_id}")
async def update_note(note_id: UUID, record: NoteBody, service: NoteDependency) -> OperationStatus:
    """
    Изменить текст заметки
    """
    if not await service.update(note_id, record):
        raise not_found(NOTE_NOT_FOUND)
    return ok()


@notes.delete("/{note_id}")
async def delete_note(note_id: UUID, service: NoteDependency) -> OperationStatus:
    """
    Удалить заметку
    """
    if not await service.delete(note_id):
        raise not_found(NOTE_NOT_FOUND)
    return ok()


@items.post("/{item_id}/restart", status_code=HTTPStatus.CREATED)
async def restart_item(item_id: UUID, service: PassDependency) -> CreatedRecord:
    """
    Начать завершённое или брошенное заново, сохранив прошлый раз в истории
    """
    try:
        pass_id = await service.restart(item_id)
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    return CreatedRecord(id=pass_id)


@contextmanager
def publication_errors() -> Generator[None]:
    """
    Перевести ожидаемые сбои переноса материалов публикации в ответы API
    """
    try:
        yield
    except PublicationNotFoundError:
        raise not_found(PUBLICATION_NOT_FOUND) from None
    except ItemNotFoundError:
        raise not_found(ITEM_NOT_FOUND) from None
    except PublicationsUnavailableError:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_UNAVAILABLE) from None


@publications.get("/{publication_id}/materials")
async def new_materials(publication_id: UUID, sync: MaterialSyncDependency) -> ReadMaterials:
    """
    Показать картинки, цитаты и пункты плана публикации, которых нет у её позиции
    """
    with publication_errors():
        return ReadMaterials.model_validate(await sync.missing(publication_id))


@publications.post("/{publication_id}/materials")
async def add_materials(
    publication_id: UUID, chosen: ChosenMaterials, sync: MaterialSyncDependency
) -> AddedMaterials:
    """
    Перенести выбранные материалы публикации в её позицию; повтор ничего не дублирует
    """
    with publication_errors():
        return AddedMaterials.model_validate(await sync.add(publication_id, chosen))


@publications.get("/{publication_id}/item-materials")
async def unpublished_materials(
    publication_id: UUID, delivery: MaterialDeliveryDependency
) -> ReadMaterials:
    """
    Показать кадры, цитаты и заметки позиции, которых нет в её публикации
    """
    with publication_errors():
        return ReadMaterials.model_validate(await delivery.missing(publication_id))


@publications.post("/{publication_id}/item-materials")
async def publish_materials(
    publication_id: UUID, chosen: ChosenMaterials, delivery: MaterialDeliveryDependency
) -> AddedMaterials:
    """
    Перенести выбранные материалы позиции в публикацию; повтор ничего не дублирует
    """
    with publication_errors():
        return AddedMaterials.model_validate(await delivery.add(publication_id, chosen))


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(UploadError, upload_error_response)
app.add_exception_handler(NoBooksError, error_response(HTTPStatus.UNPROCESSABLE_ENTITY))
app.add_exception_handler(ItemNotFinishedError, error_response(HTTPStatus.CONFLICT))
app.add_exception_handler(NotFromTrackerError, error_response(HTTPStatus.CONFLICT))
handle_unavailable_database(app)
install_monitoring(app, Service.TRACKER)
app.include_router(health_router(Service.TRACKER))
app.include_router(achievements_router())
app.include_router(items)
app.include_router(
    crud_router(
        ITEMS_PREFIX,
        TAG,
        get_tracker_service,
        CrudSchemas(CreateItem, UpdateItem, ItemListQuery, ReadItem, ItemPage),
        ITEM_NOT_FOUND,
        id_name="item_id",
    )
)
app.include_router(images)
app.include_router(media)
app.include_router(quotes)
app.include_router(notes)
app.include_router(publications)
app.include_router(overview)
