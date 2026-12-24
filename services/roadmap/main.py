"""
Сервис командного центра: планы и баги «Осьминога» и других проектов
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, FastAPI, File, UploadFile
from fastapi.responses import FileResponse

from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database
from services.common.file_responses import image_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import error_response, not_found
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.uploads import upload_chunks, upload_error_response
from services.roadmap.achievements import ACHIEVEMENTS
from services.roadmap.areas import ProjectNotFoundError, UnknownAreaError
from services.roadmap.config import RoadmapConfig
from services.roadmap.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
from services.roadmap.db.repository import roadmap_stores
from services.roadmap.dependencies import RoadmapServiceDependency, found
from services.roadmap.limits import MAX_IMAGES_PER_TASK
from services.roadmap.project_routes import PROJECT_NOT_FOUND
from services.roadmap.project_routes import router as project_router
from services.roadmap.projects import ProjectService
from services.roadmap.schema import CreateTask, Roadmap, RoadmapExport, Task, UpdateTask
from services.roadmap.service import RoadmapService, TaskNotFoundError, TooManyImagesError

TASK_NOT_FOUND: Final = "Запись не найдена"
IMAGE_NOT_FOUND: Final = "Скриншот не найден"
UNKNOWN_AREA: Final = "Неизвестная часть проекта"
TOO_MANY_IMAGES: Final = f"У записи уже {MAX_IMAGES_PER_TASK} скриншотов"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис и освободить пул соединений при остановке
    """
    config = RoadmapConfig.from_env()
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    files = LocalFileStorage(config.files_dir)
    app.state.roadmap_service = RoadmapService(
        engine, roadmap_stores, files, config.max_image_bytes
    )
    app.state.project_service = ProjectService(engine, roadmap_stores, files)
    try:
        yield
    finally:
        await engine.dispose()


router = APIRouter(prefix="/roadmap", tags=["Roadmap"])


@router.get("")
async def read_roadmap(service: RoadmapServiceDependency) -> Roadmap:
    """
    Получить сервисы и все планы и баги по порядку
    """
    return Roadmap.model_validate(await service.read(), from_attributes=True)


@router.get("/export")
async def export(service: RoadmapServiceDependency) -> RoadmapExport:
    """
    Выгрузить планы и баги в Markdown
    """
    return RoadmapExport(markdown=await service.export())


@router.post("/tasks", status_code=HTTPStatus.CREATED)
async def create_task(record: CreateTask, service: RoadmapServiceDependency) -> CreatedRecord:
    """
    Добавить пункт плана или баг
    """
    return CreatedRecord(id=await service.create(record))


@router.get("/tasks/{task_id}")
async def read_task(task_id: UUID, service: RoadmapServiceDependency) -> Task:
    """
    Получить одну запись «Осьминога» или проекта
    """
    task = await service.task(task_id)
    if task is None:
        raise not_found(TASK_NOT_FOUND)
    return Task.model_validate(task, from_attributes=True)


@router.patch("/tasks/{task_id}")
async def update_task(
    task_id: UUID, record: UpdateTask, service: RoadmapServiceDependency
) -> OperationStatus:
    """
    Изменить текст, отметку «сделано», сервис или место записи
    """
    return found(await service.update(task_id, record), TASK_NOT_FOUND)


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить запись
    """
    return found(await service.delete(task_id), TASK_NOT_FOUND)


@router.post("/tasks/{task_id}/images", status_code=HTTPStatus.CREATED)
async def add_image(
    task_id: UUID, file: Annotated[UploadFile, File()], service: RoadmapServiceDependency
) -> CreatedRecord:
    """
    Прикрепить скриншот к записи; он встаёт последним
    """
    return CreatedRecord(id=await service.add_image(task_id, upload_chunks(file)))


@router.get("/images/{image_id}/content")
async def image_content(image_id: UUID, service: RoadmapServiceDependency) -> FileResponse:
    """
    Отдать файл скриншота
    """
    return image_response(await service.image_content(image_id), IMAGE_NOT_FOUND)


@router.delete("/images/{image_id}")
async def delete_image(image_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить скриншот
    """
    return found(await service.delete_image(image_id), IMAGE_NOT_FOUND)


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(UploadError, upload_error_response)
app.add_exception_handler(TaskNotFoundError, error_response(HTTPStatus.NOT_FOUND, TASK_NOT_FOUND))
app.add_exception_handler(
    ProjectNotFoundError, error_response(HTTPStatus.NOT_FOUND, PROJECT_NOT_FOUND)
)
app.add_exception_handler(
    UnknownAreaError, error_response(HTTPStatus.UNPROCESSABLE_ENTITY, UNKNOWN_AREA)
)
app.add_exception_handler(TooManyImagesError, error_response(HTTPStatus.CONFLICT, TOO_MANY_IMAGES))
handle_unavailable_database(app)
install_monitoring(app, Service.ROADMAP)
app.include_router(health_router(Service.ROADMAP))
app.include_router(achievements_router())
app.include_router(router)
app.include_router(project_router)
