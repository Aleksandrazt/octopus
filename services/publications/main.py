"""
Сервис заготовок публикаций: текст, картинки, цитаты, версии и дневник
"""

from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

import httpx
from fastapi import (
    APIRouter,
    Body,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
)
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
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
from services.common.errors import (
    IntegrationError,
    bad_request_response,
    integration_error_response,
)
from services.common.file_responses import image_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import error_response, not_found, ok
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.schemas.tags import TagUsage
from services.common.uploads import upload_chunks, upload_error_response
from services.publications.achievements import ACHIEVEMENTS
from services.publications.config import PublicationsConfig
from services.publications.contracts import (
    Illustrations,
    Publications,
    PublicationStores,
    Quotes,
    Versions,
)
from services.publications.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
from services.publications.db.repository import (
    IllustrationRepository,
    PublicationRepository,
    QuoteRepository,
    VersionRepository,
)
from services.publications.publication_policy import PublicationConflictError
from services.publications.publish_service import DiaryDisabledError, PublishService
from services.publications.schema.publication import (
    AddedPlanPoint,
    Caption,
    ChangedSourceTypes,
    CreatePublication,
    CreateQuote,
    ForgottenDiaryEntries,
    PlanPoint,
    PublicationFeatures,
    PublicationListQuery,
    PublicationPage,
    PublishPublication,
    PublishResult,
    ReadPublication,
    ReadVersion,
    SourceKey,
    SourceType,
    UpdateIllustration,
    UpdatePublication,
    UpdateQuote,
    VersionList,
)
from services.publications.service import (
    NewIllustration,
    PlanFullError,
    PublicationNotFoundError,
    PublicationService,
)

PUBLICATION_NOT_FOUND: Final = "Публикация не найдена"
PUBLICATIONS_PREFIX: Final = "/publications"
TAG: Final = "Publications"
ILLUSTRATION_NOT_FOUND: Final = "Иллюстрация не найдена"
QUOTE_NOT_FOUND: Final = "Цитата не найдена"
VERSION_NOT_FOUND: Final = "Версия не найдена"
DIARY_UNAVAILABLE: Final = "Дневник сейчас недоступен, попробуй позже"
# Что не нашлось, если в параметре пути вместо UUID записи пришла строка вроде «notes»
NOT_FOUND_BY_PATH_ID: Final = {
    "publication_id": PUBLICATION_NOT_FOUND,
    "illustration_id": ILLUSTRATION_NOT_FOUND,
    "quote_id": QUOTE_NOT_FOUND,
    "version_id": VERSION_NOT_FOUND,
}
UUID_PARSING_ERROR: Final = "uuid_parsing"


def publication_stores(session: AsyncSession) -> PublicationStores:
    """
    Собрать репозитории Publications одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    return PublicationStores(
        publications=cast(Publications, PublicationRepository(session)),
        illustrations=cast(Illustrations, IllustrationRepository(session)),
        quotes=cast(Quotes, QuoteRepository(session)),
        versions=cast(Versions, VersionRepository(session)),
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы публикаций и освободить соединения при остановке
    """
    config = PublicationsConfig.from_env()
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    files = LocalFileStorage(config.files_dir)
    async with AsyncExitStack() as stack:
        delivery = None
        if config.diary_url:
            diary_http = await stack.enter_async_context(
                httpx.AsyncClient(timeout=DIARY_HTTP_TIMEOUT)
            )
            delivery = DiaryDelivery(HttpDiary(diary_http, config.diary_url), files)
        app.state.publication_service = PublicationService(
            engine, publication_stores, files, config.max_illustration_bytes
        )
        app.state.publish_service = PublishService(engine, publication_stores, delivery)
        try:
            yield
        finally:
            await engine.dispose()


# Сколько UUID принимает один запрос удаления или сверки
MAX_IDS_PER_REQUEST: Final = 1000
IdBatch = Annotated[list[UUID], Body(max_length=MAX_IDS_PER_REQUEST)]
SourceTypeBatch = Annotated[dict[UUID, SourceType], Body(max_length=MAX_IDS_PER_REQUEST)]
get_publication_service = state_dependency("publication_service", PublicationService)
PublicationDependency = Annotated[PublicationService, Depends(get_publication_service)]
PublishDependency = Annotated[
    PublishService, Depends(state_dependency("publish_service", PublishService))
]

router = APIRouter(prefix=PUBLICATIONS_PREFIX, tags=[TAG])


@router.get("/features")
async def features(service: PublishDependency) -> PublicationFeatures:
    """
    Сообщить, подключён ли дневник
    """
    return PublicationFeatures(diary=service.diary_connected)


@router.get("/tags")
async def tags(service: PublicationDependency) -> list[TagUsage]:
    """
    Перечислить теги публикаций: частые первыми, для подсказок и отбора
    """
    return [TagUsage(name=name, count=count) for name, count in await service.tags()]


@router.get("/source-types")
async def source_types(service: PublicationDependency) -> list[TagUsage]:
    """
    Перечислить типы источников публикаций: частые первыми, для отбора
    """
    return [TagUsage(name=name, count=count) for name, count in await service.source_types()]


@router.post("/source-types")
async def set_source_types(
    types: SourceTypeBatch, service: PublicationDependency
) -> ChangedSourceTypes:
    """
    Записать типы источников публикаций по их UUID; удалённые публикации пропускаются
    """
    return ChangedSourceTypes(changed=await service.set_source_types(types))


@router.post("/existing")
async def existing(ids: IdBatch, service: PublicationDependency) -> list[UUID]:
    """
    Вернуть те из публикаций, которые ещё есть
    """
    return await service.existing(ids)


@router.post("/diary-links/sync")
async def sync_diary_links(service: PublishDependency) -> ForgottenDiaryEntries:
    """
    Убрать ссылки на записи, удалённые в дневнике: после этого запись можно добавить снова
    """
    try:
        cleared = await service.forget_deleted()
    except DiaryUnavailableError:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, DIARY_UNAVAILABLE) from None
    return ForgottenDiaryEntries(cleared=cleared)


@router.post("/{publication_id}/publish")
async def publish(
    publication_id: UUID, request: PublishPublication, service: PublishDependency
) -> PublishResult:
    """
    Отметить публикацию выложенной и записать её в дневник
    """
    outcome = await service.publish(publication_id, request)
    return PublishResult(diary_entry_id=outcome.diary_entry_id, diary_error=outcome.diary_error)


@router.post("/{publication_id}/diary-entry", status_code=HTTPStatus.CREATED)
async def add_to_diary(publication_id: UUID, service: PublishDependency) -> CreatedRecord:
    """
    Записать выложенную публикацию в дневник; повтор вернёт ту же запись
    """
    try:
        entry_id = await service.write_diary(publication_id)
    except (DiaryUnavailableError, DiaryEntryGoneError):
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, DIARY_UNAVAILABLE) from None
    return CreatedRecord(id=entry_id)


@router.post("/{publication_id}/illustrations", status_code=HTTPStatus.CREATED)
async def add_illustration(
    publication_id: UUID,
    file: Annotated[UploadFile, File()],
    service: PublicationDependency,
    caption: Annotated[Caption | None, Form()] = None,
    source_key: Annotated[SourceKey | None, Form()] = None,
) -> CreatedRecord:
    """
    Добавить картинку в конец альбома; повтор с тем же source_key её не дублирует
    """
    details = NewIllustration(caption=caption or None, source_key=source_key)
    return CreatedRecord(
        id=await service.add_illustration(publication_id, upload_chunks(file), details)
    )


@router.get("/illustrations/{illustration_id}/content")
async def illustration_content(
    illustration_id: UUID, service: PublicationDependency
) -> FileResponse:
    """
    Отдать файл картинки
    """
    return image_response(
        await service.illustration_content(illustration_id), ILLUSTRATION_NOT_FOUND
    )


@router.patch("/illustrations/{illustration_id}")
async def update_illustration(
    illustration_id: UUID, record: UpdateIllustration, service: PublicationDependency
) -> OperationStatus:
    """
    Изменить место или подпись картинки
    """
    if not await service.update_illustration(illustration_id, record):
        raise not_found(ILLUSTRATION_NOT_FOUND)
    return ok()


@router.delete("/illustrations/{illustration_id}")
async def delete_illustration(
    illustration_id: UUID, service: PublicationDependency
) -> OperationStatus:
    """
    Удалить картинку
    """
    if not await service.delete_illustration(illustration_id):
        raise not_found(ILLUSTRATION_NOT_FOUND)
    return ok()


@router.post("/{publication_id}/quotes", status_code=HTTPStatus.CREATED)
async def add_quote(
    publication_id: UUID, record: CreateQuote, service: PublicationDependency
) -> CreatedRecord:
    """
    Добавить цитату в конец списка
    """
    return CreatedRecord(id=await service.add_quote(publication_id, record))


@router.post("/{publication_id}/plan", status_code=HTTPStatus.CREATED)
async def add_plan_point(
    publication_id: UUID, point: PlanPoint, service: PublicationDependency
) -> AddedPlanPoint:
    """
    Дописать пункт в конец плана, не трогая остальные
    """
    return AddedPlanPoint(position=await service.add_plan_point(publication_id, point))


@router.patch("/quotes/{quote_id}")
async def update_quote(
    quote_id: UUID, record: UpdateQuote, service: PublicationDependency
) -> OperationStatus:
    """
    Изменить текст, источник или место цитаты
    """
    if not await service.update_quote(quote_id, record):
        raise not_found(QUOTE_NOT_FOUND)
    return ok()


@router.delete("/quotes/{quote_id}")
async def delete_quote(quote_id: UUID, service: PublicationDependency) -> OperationStatus:
    """
    Удалить цитату
    """
    if not await service.delete_quote(quote_id):
        raise not_found(QUOTE_NOT_FOUND)
    return ok()


@router.get("/{publication_id}/versions")
async def versions(publication_id: UUID, service: PublicationDependency) -> VersionList:
    """
    Получить версии текста от новых к старым
    """
    return VersionList(
        items=[ReadVersion.model_validate(item) for item in await service.versions(publication_id)]
    )


@router.post("/{publication_id}/versions", status_code=HTTPStatus.CREATED)
async def save_version(publication_id: UUID, service: PublicationDependency) -> CreatedRecord:
    """
    Сохранить текущий текст версией; совпадающий с последней версией текст её не дублирует
    """
    version_id = await service.save_version(publication_id)
    if version_id is None:
        raise HTTPException(HTTPStatus.CONFLICT, "Пустой текст не сохраняется версией")
    return CreatedRecord(id=version_id)


@router.post("/versions/{version_id}/restore")
async def restore_version(version_id: UUID, service: PublicationDependency) -> OperationStatus:
    """
    Вернуть текст версии; текущий текст сохраняется, чтобы откат можно было отменить
    """
    if not await service.restore_version(version_id):
        raise not_found(VERSION_NOT_FOUND)
    return ok()


def malformed_id_detail(error: RequestValidationError) -> str | None:
    """
    Причина «не найдено», если запись запросили по строке, которая не UUID
    """
    names = (
        issue["loc"][-1]
        for issue in error.errors()
        if issue["type"] == UUID_PARSING_ERROR and issue["loc"][0] == "path"
    )
    return next(
        (NOT_FOUND_BY_PATH_ID[name] for name in names if name in NOT_FOUND_BY_PATH_ID), None
    )


async def validation_error_response(request: Request, error: Exception) -> Response:
    """
    Неверный UUID в адресе записи — та же запись, которой нет: 404 с понятной причиной

    Остальные ошибки проверки ввода отвечают обычным 422 FastAPI.
    """
    invalid = cast(RequestValidationError, error)
    detail = malformed_id_detail(invalid)
    if detail is None:
        return await request_validation_exception_handler(request, invalid)
    return JSONResponse(status_code=HTTPStatus.NOT_FOUND, content={"detail": detail})


ERROR_STATUSES: Final = {
    PublicationNotFoundError: HTTPStatus.NOT_FOUND,
    PublicationConflictError: HTTPStatus.CONFLICT,
    PlanFullError: HTTPStatus.CONFLICT,
    DiaryDisabledError: HTTPStatus.SERVICE_UNAVAILABLE,
}

app = FastAPI(lifespan=lifespan)
app.add_exception_handler(RequestValidationError, validation_error_response)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(UploadError, upload_error_response)
app.add_exception_handler(IntegrationError, integration_error_response)
for error, status in ERROR_STATUSES.items():
    app.add_exception_handler(error, error_response(status))
handle_unavailable_database(app)
install_monitoring(app, Service.PUBLICATIONS)
app.include_router(health_router(Service.PUBLICATIONS))
app.include_router(achievements_router())
app.include_router(router)
app.include_router(
    crud_router(
        PUBLICATIONS_PREFIX,
        TAG,
        get_publication_service,
        CrudSchemas(
            CreatePublication,
            UpdatePublication,
            PublicationListQuery,
            ReadPublication,
            PublicationPage,
        ),
        PUBLICATION_NOT_FOUND,
        id_name="publication_id",
        max_ids=MAX_IDS_PER_REQUEST,
    )
)
