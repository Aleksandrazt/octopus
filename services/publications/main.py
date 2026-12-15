"""
Сервис заготовок публикаций: текст, картинки, цитаты, версии, AI-проверка и дневник
"""

from collections.abc import AsyncGenerator, Awaitable, Callable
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
    Query,
    Request,
    UploadFile,
)
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.ai.base import AIError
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
from services.common.diary.delivery import DiaryDelivery
from services.common.errors import (
    IntegrationError,
    bad_request_response,
    integration_error_response,
)
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.secrets import ChainedSecrets, CredentialsSecrets, EnvSecrets
from services.common.timeouts import INTEGRATION_REQUEST_SECONDS, ai_request_timeout
from services.common.uploads import upload_chunks, upload_error_response
from services.publications.ai_providers import API_KEY_VARIABLES, AIProviders
from services.publications.config import PublicationsConfig
from services.publications.contracts import (
    Illustrations,
    Publications,
    PublicationStores,
    Quotes,
    Reviews,
    Versions,
)
from services.publications.db.repository import (
    IllustrationRepository,
    PublicationRepository,
    QuoteRepository,
    ReviewRepository,
    VersionRepository,
)
from services.publications.publication_policy import PublicationConflictError
from services.publications.publish_service import DiaryDisabledError, PublishService
from services.publications.review_service import ReviewService
from services.publications.schema.publication import (
    Caption,
    CreatePublication,
    CreateQuote,
    ForgottenDiaryEntries,
    ProviderList,
    PublicationFeatures,
    PublicationListQuery,
    PublicationPage,
    PublishPublication,
    PublishResult,
    ReadProvider,
    ReadPublication,
    ReadReview,
    ReadVersion,
    RequestReview,
    ReviewList,
    SourceKey,
    UpdateIllustration,
    UpdatePublication,
    UpdateQuote,
    VersionList,
)
from services.publications.service import (
    NewIllustration,
    PublicationNotFoundError,
    PublicationService,
)

PUBLICATION_NOT_FOUND: Final = "Публикация не найдена"
ILLUSTRATION_NOT_FOUND: Final = "Иллюстрация не найдена"
QUOTE_NOT_FOUND: Final = "Цитата не найдена"
VERSION_NOT_FOUND: Final = "Версия не найдена"
DIARY_UNAVAILABLE: Final = "Дневник сейчас недоступен, попробуй позже"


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
        reviews=cast(Reviews, ReviewRepository(session)),
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы публикаций и освободить соединения при остановке
    """
    config = PublicationsConfig.from_env()
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(config.files_dir)
    async with AsyncExitStack() as stack:
        client = await stack.enter_async_context(
            httpx.AsyncClient(timeout=INTEGRATION_REQUEST_SECONDS)
        )
        ai_client = stack.enter_context(httpx.Client(follow_redirects=False))
        secrets = ChainedSecrets(
            [
                CredentialsSecrets(client, config.credentials_url, config.credentials_token),
                EnvSecrets(API_KEY_VARIABLES),
            ]
        )
        delivery = None
        if config.diary_url:
            diary_http = await stack.enter_async_context(
                httpx.AsyncClient(timeout=DIARY_HTTP_TIMEOUT)
            )
            delivery = DiaryDelivery(HttpDiary(diary_http, config.diary_url), files)
        providers = AIProviders(ai_client, secrets, config.models)
        app.state.publication_service = PublicationService(
            engine, publication_stores, files, config.max_illustration_bytes
        )
        app.state.ai_providers = providers
        app.state.review_service = ReviewService(
            engine, publication_stores, providers, ai_request_timeout()
        )
        app.state.publish_service = PublishService(engine, publication_stores, delivery)
        try:
            yield
        finally:
            await engine.dispose()


# Сколько UUID принимает один запрос удаления или сверки
MAX_IDS_PER_REQUEST: Final = 1000
IdBatch = Annotated[list[UUID], Body(max_length=MAX_IDS_PER_REQUEST)]
PublicationDependency = Annotated[
    PublicationService, Depends(state_dependency("publication_service", PublicationService))
]
ReviewDependency = Annotated[
    ReviewService, Depends(state_dependency("review_service", ReviewService))
]
PublishDependency = Annotated[
    PublishService, Depends(state_dependency("publish_service", PublishService))
]
ProvidersDependency = Annotated[AIProviders, Depends(state_dependency("ai_providers", AIProviders))]

router = APIRouter(prefix="/publications", tags=["Publications"])


def not_found(detail: str = PUBLICATION_NOT_FOUND) -> HTTPException:
    """
    Формирует ответ об отсутствующем объекте
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


def ok() -> OperationStatus:
    """
    Ответ об успешной операции
    """
    return OperationStatus(status=Status.OK)


@router.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreatePublication, service: PublicationDependency) -> CreatedRecord:
    """
    Создать заготовку; с тем же source_key вернуть уже созданную
    """
    return CreatedRecord(id=await service.create(record))


@router.get("")
async def get_list(
    query: Annotated[PublicationListQuery, Query()], service: PublicationDependency
) -> PublicationPage:
    """
    Получить страницу публикаций
    """
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    return PublicationPage(
        items=[ReadPublication.model_validate(item) for item in page.items],
        next_cursor=page.next_cursor,
    )


@router.get("/features")
async def features(service: PublishDependency) -> PublicationFeatures:
    """
    Сообщить, подключён ли дневник
    """
    return PublicationFeatures(diary=service.diary_connected)


@router.get("/ai-providers")
async def ai_providers(providers: ProvidersDependency) -> ProviderList:
    """
    Перечислить AI-провайдеры и отметить те, для которых задан ключ
    """
    return ProviderList(
        items=[
            ReadProvider(provider=item.provider, name=item.name, configured=item.configured)
            for item in await providers.states()
        ]
    )


@router.post("/bulk-delete")
async def delete_many(ids: IdBatch, service: PublicationDependency) -> DeletedRecords:
    """
    Удалить публикации вместе с картинками, цитатами и версиями
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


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


@router.get("/{publication_id}")
async def read(publication_id: UUID, service: PublicationDependency) -> ReadPublication:
    """
    Прочитать публикацию с картинками и цитатами
    """
    publication = await service.get(publication_id)
    if publication is None:
        raise not_found()
    return ReadPublication.model_validate(publication)


@router.patch("/{publication_id}")
async def update(
    publication_id: UUID, record: UpdatePublication, service: PublicationDependency
) -> OperationStatus:
    """
    Изменить заголовок, текст, стадию или ссылку на пост
    """
    if not await service.update(publication_id, record):
        raise not_found()
    return ok()


@router.post("/{publication_id}/publish")
async def publish(
    publication_id: UUID, request: PublishPublication, service: PublishDependency
) -> PublishResult:
    """
    Отметить публикацию выложенной и записать её в дневник
    """
    return await service.publish(publication_id, request)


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
    content = await service.illustration_content(illustration_id)
    if content is None:
        raise not_found(ILLUSTRATION_NOT_FOUND)
    return FileResponse(content.path, media_type=content.content_type)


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


@router.post("/{publication_id}/reviews", status_code=HTTPStatus.CREATED)
async def review(
    publication_id: UUID, request: RequestReview, service: ReviewDependency
) -> ReadReview:
    """
    Отправить текст на вычитку или за рецензией выбранному AI-провайдеру
    """
    return ReadReview.model_validate(await service.review(publication_id, request))


@router.get("/{publication_id}/reviews")
async def reviews(publication_id: UUID, service: PublicationDependency) -> ReviewList:
    """
    Получить результаты проверок от новых к старым
    """
    return ReviewList(
        items=[ReadReview.model_validate(item) for item in await service.reviews(publication_id)]
    )


def detail_response(status: HTTPStatus) -> Callable[[Request, Exception], Awaitable[JSONResponse]]:
    """
    Создать обработчик, возвращающий текст исключения с заданным статусом
    """

    async def handler(request: Request, exc: Exception) -> JSONResponse:
        """
        Вернуть причину отказа
        """
        return JSONResponse(status_code=status, content={"detail": str(exc)})

    return handler


ERROR_STATUSES: Final = {
    PublicationNotFoundError: HTTPStatus.NOT_FOUND,
    PublicationConflictError: HTTPStatus.CONFLICT,
    DiaryDisabledError: HTTPStatus.SERVICE_UNAVAILABLE,
    AIError: HTTPStatus.BAD_GATEWAY,
}

app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(UploadError, upload_error_response)
app.add_exception_handler(IntegrationError, integration_error_response)
for error, status in ERROR_STATUSES.items():
    app.add_exception_handler(error, detail_response(status))
app.include_router(health_router(Service.PUBLICATIONS))
app.include_router(router)
