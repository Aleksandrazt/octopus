"""
Личный музей: работы с изображениями, залы-подборки, обзор коллекции и работа дня
"""

from collections.abc import AsyncGenerator, Sequence
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    File,
    Form,
    Query,
    UploadFile,
)
from fastapi.responses import FileResponse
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
from services.common.errors import bad_request_response
from services.common.file_responses import image_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import ExceptionHandler, error_response, not_found, ok
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.uploads import upload_chunks, upload_error_response
from services.museum.achievements import ACHIEVEMENTS
from services.museum.config import MuseumConfig
from services.museum.contracts import (
    Exhibits,
    GroupRow,
    Halls,
    Images,
    MuseumStores,
    WorkData,
    Works,
)
from services.museum.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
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
from services.museum.schema.overview import Group, Overview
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
    CollectionOverview,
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
WORKS_PREFIX: Final = "/museum/works"
TAG: Final = "Museum"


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
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    files = LocalFileStorage(config.files_dir)
    app.state.work_service = WorkService(engine, museum_stores, files, config.max_image_bytes)
    app.state.hall_service = HallService(engine, museum_stores)
    try:
        yield
    finally:
        await engine.dispose()


get_work_service = state_dependency("work_service", WorkService)
WorkServiceDependency = Annotated[WorkService, Depends(get_work_service)]
HallServiceDependency = Annotated[
    HallService, Depends(state_dependency("hall_service", HallService))
]

works = APIRouter(prefix=WORKS_PREFIX, tags=[TAG])
images = APIRouter(prefix="/museum/images", tags=[TAG])
halls = APIRouter(prefix="/museum/halls", tags=[TAG])
overview = APIRouter(prefix="/museum", tags=[TAG])


def groups[KeyT](rows: Sequence[GroupRow]) -> list[Group[KeyT]]:
    """
    Перевести строки группировки в группы обзора
    """
    return [Group[KeyT](key=key, count=count, cover_image_id=cover) for key, count, cover in rows]


def collection(found: CollectionOverview) -> Overview:
    """
    Обзор коллекции в ответе API
    """
    return Overview(
        total=found.total,
        authors=groups(found.authors),
        kinds=groups(found.kinds),
        tags=groups(found.tags),
        centuries=groups(found.centuries),
        places=groups(found.places),
    )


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
    return collection(await service.overview())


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
    return image_response(await service.image_content(image_id), IMAGE_NOT_FOUND)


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


ERROR_HANDLERS: Final[dict[type[Exception], ExceptionHandler]] = {
    InvalidCursor: bad_request_response,
    IntegrityError: integrity_error_response,
    UploadError: upload_error_response,
    WorkNotFoundError: error_response(HTTPStatus.NOT_FOUND, WORK_NOT_FOUND),
    HallNotFoundError: error_response(HTTPStatus.NOT_FOUND, HALL_NOT_FOUND),
}

app = FastAPI(lifespan=lifespan)
for error, handler in ERROR_HANDLERS.items():
    app.add_exception_handler(error, handler)
handle_unavailable_database(app)
install_monitoring(app, Service.MUSEUM)
app.include_router(health_router(Service.MUSEUM))
app.include_router(achievements_router())
app.include_router(overview)
app.include_router(works)
app.include_router(
    crud_router(
        WORKS_PREFIX,
        TAG,
        get_work_service,
        CrudSchemas(CreateWork, UpdateWork, WorkListQuery, ReadWork, WorkPage),
        WORK_NOT_FOUND,
        id_name="work_id",
        max_ids=MAX_IDS_PER_REQUEST,
    )
)
app.include_router(images)
app.include_router(halls)
