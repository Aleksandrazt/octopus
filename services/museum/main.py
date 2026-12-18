"""
Личный музей: работы с изображениями, залы-подборки, обзор коллекции и работа дня
"""

from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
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
from services.common.errors import bad_request_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.uploads import upload_chunks, upload_error_response
from services.museum.config import MuseumConfig
from services.museum.contracts import Exhibits, Halls, Images, MuseumStores, WorkData, Works
from services.museum.db.repository import (
    ExhibitRepository,
    HallRepository,
    ImageRepository,
    WorkRepository,
)
from services.museum.schema.hall import (
    CreateHall,
    HallSummary,
    HangedWork,
    HangWork,
    ReadHall,
    UpdateHall,
    UpdateHangedWork,
)
from services.museum.schema.overview import Overview
from services.museum.schema.work import (
    Caption,
    CreateWork,
    DailyQuery,
    PickedWork,
    RandomQuery,
    ReadWork,
    UpdateImage,
    UpdateWork,
    WorkListQuery,
    WorkPage,
)
from services.museum.service import (
    HallNotFoundError,
    HallService,
    HallSummaryData,
    WorkNotFoundError,
    WorkService,
)

WORK_NOT_FOUND: Final = "Работа не найдена"
IMAGE_NOT_FOUND: Final = "Изображение не найдено"
HALL_NOT_FOUND: Final = "Зал не найден"
EXHIBIT_NOT_FOUND: Final = "Работы нет в этом зале"
# Сколько UUID принимает один запрос удаления
MAX_IDS_PER_REQUEST: Final = 1000
IdBatch = Annotated[list[UUID], Body(max_length=MAX_IDS_PER_REQUEST)]


def museum_stores(session: AsyncSession) -> MuseumStores:
    """
    Собрать репозитории Museum одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах
    return MuseumStores(
        works=cast(Works, WorkRepository(session)),
        images=cast(Images, ImageRepository(session)),
        halls=cast(Halls, HallRepository(session)),
        exhibits=cast(Exhibits, ExhibitRepository(session)),
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы работ и залов и освободить соединения при остановке
    """
    config = MuseumConfig.from_env()
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(config.files_dir)
    app.state.work_service = WorkService(engine, museum_stores, files, config.max_image_bytes)
    app.state.hall_service = HallService(engine, museum_stores)
    try:
        yield
    finally:
        await engine.dispose()


WorkServiceDependency = Annotated[
    WorkService, Depends(state_dependency("work_service", WorkService))
]
HallServiceDependency = Annotated[
    HallService, Depends(state_dependency("hall_service", HallService))
]

works = APIRouter(prefix="/museum/works", tags=["Museum"])
images = APIRouter(prefix="/museum/images", tags=["Museum"])
halls = APIRouter(prefix="/museum/halls", tags=["Museum"])
overview = APIRouter(prefix="/museum", tags=["Museum"])


def not_found(detail: str) -> HTTPException:
    """
    Формирует ответ об отсутствующей работе, изображении или зале
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


def ok() -> OperationStatus:
    """
    Ответ об успешной операции
    """
    return OperationStatus(status=Status.OK)


def picked(work: WorkData | None) -> PickedWork:
    """
    Ответ с выбранной работой или пустой, если работ с изображениями нет
    """
    return PickedWork(work=None if work is None else ReadWork.model_validate(work))


def hall_summary(summary: HallSummaryData) -> dict[str, object]:
    """
    Поля зала для ответа: сам зал, число работ и обложка
    """
    hall = summary.hall
    return {
        "id_": hall.id_,
        "title": hall.title,
        "description": hall.description,
        "cover_work_id": hall.cover_work_id,
        "cover_image_id": summary.cover_image_id,
        "position": hall.position,
        "works": summary.works,
        "created_at": hall.created_at,
    }


@overview.get("/overview")
async def collection_overview(service: WorkServiceDependency) -> Overview:
    """
    Получить коллекцию в разрезах: авторы, виды, теги, века и места с числом работ
    """
    return await service.overview()


@works.get("/daily")
async def daily(
    query: Annotated[DailyQuery, Query()], service: WorkServiceDependency
) -> PickedWork:
    """
    Получить работу дня: весь день одна и та же, на следующий день — следующая
    """
    return picked(await service.daily(query.day))


@works.get("/random")
async def random_work(
    query: Annotated[RandomQuery, Query()], service: WorkServiceDependency
) -> PickedWork:
    """
    Получить случайную работу с изображением, по возможности не exclude
    """
    return picked(await service.random(query.exclude))


@works.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreateWork, service: WorkServiceDependency) -> CreatedRecord:
    """
    Добавить работу; изображения загружаются отдельным запросом
    """
    return CreatedRecord(id=await service.create(record))


@works.get("")
async def get_list(
    query: Annotated[WorkListQuery, Query()], service: WorkServiceDependency
) -> WorkPage:
    """
    Получить страницу работ с фильтрами, поиском и сортировкой
    """
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    return WorkPage(
        items=[ReadWork.model_validate(item) for item in page.items], next_cursor=page.next_cursor
    )


@works.post("/bulk-delete")
async def delete_many(ids: IdBatch, service: WorkServiceDependency) -> DeletedRecords:
    """
    Удалить работы вместе с изображениями; из залов они снимаются
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@works.get("/{work_id}")
async def read(work_id: UUID, service: WorkServiceDependency) -> ReadWork:
    """
    Прочитать работу с изображениями и залами
    """
    work = await service.get(work_id)
    if work is None:
        raise not_found(WORK_NOT_FOUND)
    return ReadWork.model_validate(work)


@works.patch("/{work_id}")
async def update(
    work_id: UUID, record: UpdateWork, service: WorkServiceDependency
) -> OperationStatus:
    """
    Изменить поля работы; век пересчитывается при смене года или эпохи
    """
    if not await service.update(work_id, record):
        raise not_found(WORK_NOT_FOUND)
    return ok()


@works.post("/{work_id}/images", status_code=HTTPStatus.CREATED)
async def add_image(
    work_id: UUID,
    file: Annotated[UploadFile, File()],
    service: WorkServiceDependency,
    caption: Annotated[Caption | None, Form()] = None,
) -> CreatedRecord:
    """
    Добавить изображение в конец работы; первое становится обложкой
    """
    return CreatedRecord(id=await service.add_image(work_id, upload_chunks(file), caption))


@images.get("/{image_id}/content")
async def image_content(image_id: UUID, service: WorkServiceDependency) -> FileResponse:
    """
    Отдать файл изображения
    """
    content = await service.image_content(image_id)
    if content is None:
        raise not_found(IMAGE_NOT_FOUND)
    return FileResponse(content.path, media_type=content.content_type)


@images.patch("/{image_id}")
async def update_image(
    image_id: UUID, record: UpdateImage, service: WorkServiceDependency
) -> OperationStatus:
    """
    Изменить подпись или место изображения; место 0 делает его обложкой
    """
    if not await service.update_image(image_id, record):
        raise not_found(IMAGE_NOT_FOUND)
    return ok()


@images.delete("/{image_id}")
async def delete_image(image_id: UUID, service: WorkServiceDependency) -> OperationStatus:
    """
    Удалить изображение
    """
    if not await service.delete_image(image_id):
        raise not_found(IMAGE_NOT_FOUND)
    return ok()


@halls.get("")
async def hall_list(service: HallServiceDependency) -> list[HallSummary]:
    """
    Получить залы по порядку с числом работ и обложкой
    """
    return [HallSummary(**hall_summary(summary)) for summary in await service.summaries()]


@halls.post("", status_code=HTTPStatus.CREATED)
async def create_hall(record: CreateHall, service: HallServiceDependency) -> CreatedRecord:
    """
    Создать зал последним в списке
    """
    return CreatedRecord(id=await service.create(record))


@halls.get("/{hall_id}")
async def read_hall(hall_id: UUID, service: HallServiceDependency) -> ReadHall:
    """
    Прочитать зал с работами по порядку развески
    """
    exhibition = await service.read(hall_id)
    if exhibition is None:
        raise not_found(HALL_NOT_FOUND)
    return ReadHall(
        **hall_summary(exhibition.summary),
        exhibits=[
            HangedWork(
                position=link.position, caption=link.caption, work=ReadWork.model_validate(work)
            )
            for link, work in exhibition.exhibits
        ],
    )


@halls.patch("/{hall_id}")
async def update_hall(
    hall_id: UUID, record: UpdateHall, service: HallServiceDependency
) -> OperationStatus:
    """
    Изменить название, описание, обложку или место зала
    """
    if not await service.update(hall_id, record):
        raise not_found(HALL_NOT_FOUND)
    return ok()


@halls.delete("/{hall_id}")
async def delete_hall(hall_id: UUID, service: HallServiceDependency) -> OperationStatus:
    """
    Удалить зал; работы остаются в коллекции
    """
    if not await service.delete(hall_id):
        raise not_found(HALL_NOT_FOUND)
    return ok()


@halls.post("/{hall_id}/works")
async def hang_work(
    hall_id: UUID, record: HangWork, service: HallServiceDependency
) -> OperationStatus:
    """
    Повесить работу в конец зала; повтор ничего не меняет
    """
    await service.hang(hall_id, record)
    return ok()


@halls.patch("/{hall_id}/works/{work_id}")
async def update_exhibit(
    hall_id: UUID, work_id: UUID, record: UpdateHangedWork, service: HallServiceDependency
) -> OperationStatus:
    """
    Изменить подпись или место работы в зале
    """
    if not await service.update_exhibit(hall_id, work_id, record):
        raise not_found(EXHIBIT_NOT_FOUND)
    return ok()


@halls.delete("/{hall_id}/works/{work_id}")
async def remove_exhibit(
    hall_id: UUID, work_id: UUID, service: HallServiceDependency
) -> OperationStatus:
    """
    Снять работу из зала; сама работа остаётся в коллекции
    """
    if not await service.remove(hall_id, work_id):
        raise not_found(EXHIBIT_NOT_FOUND)
    return ok()


async def not_found_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Вернуть 404 с причиной: работы или зала нет
    """
    return JSONResponse(status_code=HTTPStatus.NOT_FOUND, content={"detail": str(exc)})


ERROR_HANDLERS: Final[
    dict[type[Exception], Callable[[Request, Exception], Awaitable[JSONResponse]]]
] = {
    InvalidCursor: bad_request_response,
    IntegrityError: integrity_error_response,
    UploadError: upload_error_response,
    WorkNotFoundError: not_found_response,
    HallNotFoundError: not_found_response,
}

app = FastAPI(lifespan=lifespan)
for error, handler in ERROR_HANDLERS.items():
    app.add_exception_handler(error, handler)
install_monitoring(app, Service.MUSEUM)
app.include_router(health_router(Service.MUSEUM))
app.include_router(overview)
app.include_router(works)
app.include_router(images)
app.include_router(halls)
