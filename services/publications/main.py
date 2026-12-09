"""
Сервис публикаций в Telegram-каналах
"""

from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.ai.base import AIError
from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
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
from services.common.timeouts import (
    INTEGRATION_REQUEST_SECONDS,
    ai_request_timeout,
    telegram_request_timeout,
)
from services.common.uploads import upload_chunks, upload_error_response
from services.publications.ai_providers import API_KEY_VARIABLES, AIProviders
from services.publications.config import PublicationsConfig
from services.publications.contracts import (
    Illustrations,
    Publications,
    PublicationStores,
    Reviews,
)
from services.publications.db.repository import (
    IllustrationRepository,
    PublicationRepository,
    ReviewRepository,
)
from services.publications.publication_policy import PublicationConflictError, ScheduleTimeError
from services.publications.review_service import ReviewService
from services.publications.schedule_service import ScheduleService
from services.publications.schema.publication import (
    ChannelList,
    CreatePublication,
    PublicationListQuery,
    PublicationPage,
    ReadChannel,
    ReadPublication,
    ReadReview,
    RequestReview,
    ReviewList,
    SchedulePublication,
    UpdateIllustration,
    UpdatePublication,
)
from services.publications.service import PublicationNotFoundError, PublicationService
from services.publications.telegram import SECRET_VARIABLES, TelethonPublisher

PUBLICATION_NOT_FOUND: Final = "Публикация не найдена"
ILLUSTRATION_NOT_FOUND: Final = "Иллюстрация не найдена"


def publication_stores(session: AsyncSession) -> PublicationStores:
    """
    Собрать репозитории Publications одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    return PublicationStores(
        publications=cast(Publications, PublicationRepository(session)),
        illustrations=cast(Illustrations, IllustrationRepository(session)),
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
    async with httpx.AsyncClient(timeout=INTEGRATION_REQUEST_SECONDS) as client:
        with httpx.Client(follow_redirects=False) as ai_client:
            secrets = ChainedSecrets(
                [
                    CredentialsSecrets(client, config.credentials_url, config.credentials_token),
                    EnvSecrets({**API_KEY_VARIABLES, **SECRET_VARIABLES}),
                ]
            )
            publisher = TelethonPublisher(
                config.telegram_api_id, secrets, telegram_request_timeout()
            )
            app.state.publication_service = PublicationService(
                engine, publication_stores, files, config.max_illustration_bytes
            )
            app.state.review_service = ReviewService(
                engine,
                publication_stores,
                AIProviders(ai_client, secrets, config.models),
                ai_request_timeout(),
            )
            app.state.schedule_service = ScheduleService(
                engine, publication_stores, publisher, files
            )
            try:
                yield
            finally:
                await publisher.close()
                await engine.dispose()


PublicationDependency = Annotated[
    PublicationService, Depends(state_dependency("publication_service", PublicationService))
]
ReviewDependency = Annotated[
    ReviewService, Depends(state_dependency("review_service", ReviewService))
]
ScheduleDependency = Annotated[
    ScheduleService, Depends(state_dependency("schedule_service", ScheduleService))
]

router = APIRouter(prefix="/publications", tags=["Publications"])


def not_found(detail: str = PUBLICATION_NOT_FOUND) -> HTTPException:
    """
    Формирует ответ об отсутствующем объекте
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


@router.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreatePublication, service: PublicationDependency) -> CreatedRecord:
    """
    Создать черновик публикации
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


@router.get("/channels")
async def channels(service: ScheduleDependency) -> ChannelList:
    """
    Получить каналы, в которые аккаунт может публиковать
    """
    return ChannelList(
        items=[
            ReadChannel(id=item.id, title=item.title, username=item.username)
            for item in await service.channels()
        ]
    )


@router.post("/bulk-delete")
async def delete_many(ids: list[UUID], service: PublicationDependency) -> DeletedRecords:
    """
    Удалить незапланированные публикации; запланированные нужно сначала отменить
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@router.get("/{publication_id}")
async def read(publication_id: UUID, service: PublicationDependency) -> ReadPublication:
    """
    Прочитать публикацию с иллюстрациями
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
    Изменить текст, заголовок или разметку черновика
    """
    if not await service.update(publication_id, record):
        raise not_found()
    return OperationStatus(status=Status.OK)


@router.post("/{publication_id}/illustrations", status_code=HTTPStatus.CREATED)
async def add_illustration(
    publication_id: UUID, file: Annotated[UploadFile, File()], service: PublicationDependency
) -> CreatedRecord:
    """
    Добавить иллюстрацию в конец альбома
    """
    return CreatedRecord(id=await service.add_illustration(publication_id, upload_chunks(file)))


@router.get("/illustrations/{illustration_id}/content")
async def illustration_content(
    illustration_id: UUID, service: PublicationDependency
) -> FileResponse:
    """
    Отдать файл иллюстрации
    """
    content = await service.illustration_content(illustration_id)
    if content is None:
        raise not_found(ILLUSTRATION_NOT_FOUND)
    return FileResponse(content.path, media_type=content.content_type)


@router.patch("/illustrations/{illustration_id}")
async def move_illustration(
    illustration_id: UUID, record: UpdateIllustration, service: PublicationDependency
) -> OperationStatus:
    """
    Изменить место иллюстрации в альбоме
    """
    if not await service.move_illustration(illustration_id, record):
        raise not_found(ILLUSTRATION_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@router.delete("/illustrations/{illustration_id}")
async def delete_illustration(
    illustration_id: UUID, service: PublicationDependency
) -> OperationStatus:
    """
    Удалить иллюстрацию
    """
    if not await service.delete_illustration(illustration_id):
        raise not_found(ILLUSTRATION_NOT_FOUND)
    return OperationStatus(status=Status.OK)


@router.post("/{publication_id}/reviews", status_code=HTTPStatus.CREATED)
async def review(
    publication_id: UUID, request: RequestReview, service: ReviewDependency
) -> ReadReview:
    """
    Проверить текущий текст выбранным AI-провайдером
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


@router.put("/{publication_id}/schedule")
async def schedule(
    publication_id: UUID, request: SchedulePublication, service: ScheduleDependency
) -> OperationStatus:
    """
    Поставить публикацию в отложенные сообщения канала
    """
    await service.schedule(publication_id, request)
    return OperationStatus(status=Status.OK)


@router.delete("/{publication_id}/schedule")
async def cancel(publication_id: UUID, service: ScheduleDependency) -> OperationStatus:
    """
    Удалить отложенные сообщения и вернуть публикацию в черновик
    """
    await service.cancel(publication_id)
    return OperationStatus(status=Status.OK)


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
    ScheduleTimeError: HTTPStatus.UNPROCESSABLE_ENTITY,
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
