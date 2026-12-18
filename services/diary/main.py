"""
Сервис дневника
"""

import asyncio
import logging
from collections.abc import AsyncGenerator, Callable, Iterable
from contextlib import asynccontextmanager, suppress
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import (
    APIRouter,
    Body,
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
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response, http_error
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.uploads import upload_chunks, upload_error_response
from services.diary.config import DiaryConfig
from services.diary.contracts import Entries, EntryData, Photos, Templates
from services.diary.db.repository import EntryRepository, PhotoRepository, TemplateRepository
from services.diary.schema.entry import (
    AddedPhoto,
    CalendarDay,
    CalendarQuery,
    Caption,
    CreateEntry,
    EntryListQuery,
    EntryPage,
    FoundPhoto,
    OnThisDayQuery,
    RandomMemoriesQuery,
    ReadEntry,
    ReadPhoto,
    TaggedPhotosQuery,
    Tags,
    TagUsage,
    UpdateEntry,
    UpdatePhoto,
)
from services.diary.schema.template import (
    CreateTemplate,
    InvalidTitlePatternError,
    InvalidValuesError,
    ReadTemplate,
    UpdateTemplate,
)
from services.diary.service import (
    DiaryService,
    EntryNotFoundError,
    InvalidFollowUpError,
    TaggedPhoto,
    TemplateInUseError,
    TemplateNotFoundError,
    TemplateService,
    media_rules,
)

logger = logging.getLogger(__name__)

ENTRY_NOT_FOUND: Final = "Запись дневника не найдена"
PHOTO_NOT_FOUND: Final = "Фотография не найдена"
TEMPLATE_NOT_FOUND: Final = "Шаблон записи не найден"
TEMPLATE_NAME_TAKEN: Final = "Шаблон с таким названием уже есть"
# Сколько UUID можно сверить за один запрос /diary/entries/existing
MAX_EXISTING_IDS: Final = 1000


async def fill_missing_sha256(service: DiaryService) -> None:
    """
    Досчитать хеши фото, загруженных до проверки дублей, и записать итог в журнал
    """
    try:
        filled = await service.fill_missing_sha256()
    except Exception:
        logger.exception("Не удалось досчитать хеши фотографий дневника")
        return
    if filled:
        logger.info("Посчитаны хеши фотографий дневника: %s", filled)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис дневника и освободить пул соединений при остановке
    """
    config = DiaryConfig.from_env()
    engine = DatabaseEngine(database_url())
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    templates_factory = cast(Callable[[AsyncSession], Templates], TemplateRepository)
    app.state.diary_service = DiaryService(
        engine,
        cast(Callable[[AsyncSession], Entries], EntryRepository),
        cast(Callable[[AsyncSession], Photos], PhotoRepository),
        templates_factory,
        LocalFileStorage(config.files_dir),
        media_rules(config.max_photo_bytes, config.max_video_bytes),
    )
    app.state.template_service = TemplateService(engine, templates_factory)
    # Хеши старых фото считаются в фоне: большие видео не задерживают запуск сервиса
    hashing = asyncio.create_task(fill_missing_sha256(app.state.diary_service))
    try:
        yield
    finally:
        hashing.cancel()
        with suppress(asyncio.CancelledError):
            await hashing
        await engine.dispose()


get_diary_service = state_dependency("diary_service", DiaryService)
DiaryDependency = Annotated[DiaryService, Depends(get_diary_service)]
get_template_service = state_dependency("template_service", TemplateService)
TemplateDependency = Annotated[TemplateService, Depends(get_template_service)]

entries = APIRouter(prefix="/diary/entries", tags=["Diary"])
photos = APIRouter(prefix="/diary/photos", tags=["Diary"])
templates = APIRouter(prefix="/diary/templates", tags=["Diary"])
overview = APIRouter(prefix="/diary", tags=["Diary"])


def not_found(detail: str) -> HTTPException:
    """
    Формирует ответ об отсутствующем объекте дневника
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


async def unprocessable_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Значения записи не подходят к полям её шаблона или заголовок — к полям шаблона
    """
    return JSONResponse(status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": str(exc)})


async def template_not_found_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Запись ссылается на шаблон, которого нет
    """
    return JSONResponse(
        status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": TEMPLATE_NOT_FOUND}
    )


def read_entries(found: Iterable[EntryData]) -> list[ReadEntry]:
    """
    Перевести записи сервиса в ответ API
    """
    return [ReadEntry.model_validate(entry) for entry in found]


def found_photo(found: TaggedPhoto) -> FoundPhoto:
    """
    Дополнить фотографию из поиска датой и идентификатором её записи
    """
    photo = ReadPhoto.model_validate(found.photo).model_dump(exclude={"content_url", "kind"})
    return FoundPhoto(**photo, entry_id=found.photo.entry_id, entry_date=found.entry_date)


@overview.get("/calendar")
async def calendar(
    query: Annotated[CalendarQuery, Query()], service: DiaryDependency
) -> list[CalendarDay]:
    """
    Получить дни месяца с записями, числом фотографий и обложкой
    """
    return await service.calendar(query.year, query.month)


@overview.get("/memories/on-this-day")
async def on_this_day(
    query: Annotated[OnThisDayQuery, Query()], service: DiaryDependency
) -> list[ReadEntry]:
    """
    Получить записи прошлых лет за тот же день
    """
    return read_entries(await service.on_this_day(query.on))


@overview.get("/memories/random")
async def random_memories(
    query: Annotated[RandomMemoriesQuery, Query()], service: DiaryDependency
) -> list[ReadEntry]:
    """
    Получить случайную подборку записей
    """
    return read_entries(await service.random_memories(query.limit))


@overview.get("/tags")
async def tag_usage(service: DiaryDependency) -> list[TagUsage]:
    """
    Получить теги фотографий с числом использований
    """
    return [TagUsage(name=name, count=count) for name, count in await service.tag_usage()]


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
    return EntryPage(items=read_entries(page.items), next_cursor=page.next_cursor)


@entries.post("/bulk-delete")
async def delete_many(ids: list[UUID], service: DiaryDependency) -> DeletedRecords:
    """
    Удалить записи вместе с фотографиями
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@entries.post("/existing")
async def existing(
    ids: Annotated[list[UUID], Body(max_length=MAX_EXISTING_IDS)], service: DiaryDependency
) -> list[UUID]:
    """
    Вернуть те из переданных UUID, записи которых ещё есть

    Трекер по ответу убирает ссылки на записи, удалённые в дневнике.
    """
    return await service.existing(ids)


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
    response: Response,
    caption: Annotated[Caption | None, Form()] = None,
    tags: Annotated[Tags | None, Form()] = None,
) -> AddedPhoto:
    """
    Прикрепить фотографию с подписью и тегами в конец записи

    Такой же файл, уже загруженный в этот день, не сохраняется: ответ 200 с UUID
    имеющейся фотографии и duplicate=true вместо 201.
    """
    try:
        added = await service.add_photo(entry_id, upload_chunks(file), caption, tags or [])
    except EntryNotFoundError:
        raise not_found(ENTRY_NOT_FOUND) from None
    if added.duplicate:
        response.status_code = HTTPStatus.OK
    return added


@templates.get("")
async def list_templates(service: TemplateDependency) -> list[ReadTemplate]:
    """
    Получить все шаблоны особых записей по алфавиту
    """
    return [ReadTemplate.model_validate(template) for template in await service.all()]


@templates.post("", status_code=HTTPStatus.CREATED)
@http_error((IntegrityError,), HTTPStatus.CONFLICT, TEMPLATE_NAME_TAKEN)
async def create_template(record: CreateTemplate, service: TemplateDependency) -> CreatedRecord:
    """
    Создать шаблон с полями
    """
    return CreatedRecord(id=await service.create(record))


@templates.get("/{template_id}")
async def read_template(template_id: UUID, service: TemplateDependency) -> ReadTemplate:
    """
    Прочитать шаблон
    """
    template = await service.get(template_id)
    if template is None:
        raise not_found(TEMPLATE_NOT_FOUND)
    return ReadTemplate.model_validate(template)


@templates.patch("/{template_id}")
@http_error((IntegrityError,), HTTPStatus.CONFLICT, TEMPLATE_NAME_TAKEN)
async def update_template(
    template_id: UUID, record: UpdateTemplate, service: TemplateDependency
) -> OperationStatus:
    """
    Изменить название, поля или показ в воспоминаниях; значения убранных полей остаются
    """
    if not await service.update(template_id, record):
        raise not_found(TEMPLATE_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@templates.delete("/{template_id}")
async def delete_template(template_id: UUID, service: TemplateDependency) -> OperationStatus:
    """
    Удалить шаблон, по которому нет записей
    """
    try:
        deleted = await service.delete(template_id)
    except TemplateInUseError as in_use:
        raise HTTPException(
            HTTPStatus.CONFLICT,
            f"По шаблону есть записи ({in_use.entries}), сначала удали их или смени им тип",
        ) from None
    if not deleted:
        raise not_found(TEMPLATE_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@photos.get("")
async def photos_with_tag(
    query: Annotated[TaggedPhotosQuery, Query()], service: DiaryDependency
) -> list[FoundPhoto]:
    """
    Найти фотографии с тегом, новые записи первыми
    """
    return [found_photo(found) for found in await service.photos_with_tag(query.tag, query.limit)]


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
    Изменить подпись, теги или место фотографии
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
app.add_exception_handler(InvalidValuesError, unprocessable_response)
app.add_exception_handler(InvalidTitlePatternError, unprocessable_response)
app.add_exception_handler(InvalidFollowUpError, unprocessable_response)
app.add_exception_handler(TemplateNotFoundError, template_not_found_response)
install_monitoring(app, Service.DIARY)
app.include_router(health_router(Service.DIARY))
app.include_router(entries)
app.include_router(photos)
app.include_router(templates)
app.include_router(overview)
