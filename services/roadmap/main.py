"""
Сервис командного центра: планы и баги по сервисам «Осьминога»
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.dependencies import state_dependency
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.uploads import upload_chunks, upload_error_response
from services.roadmap.config import RoadmapConfig
from services.roadmap.db.repository import roadmap_stores
from services.roadmap.limits import MAX_IMAGES_PER_TASK
from services.roadmap.schema import CreateTask, Roadmap, RoadmapExport, UpdateTask
from services.roadmap.service import RoadmapService, TaskNotFoundError, TooManyImagesError

TASK_NOT_FOUND: Final = "Запись не найдена"
IMAGE_NOT_FOUND: Final = "Скриншот не найден"
TOO_MANY_IMAGES: Final = f"У записи уже {MAX_IMAGES_PER_TASK} скриншотов"
OK: Final = OperationStatus(status=Status.OK)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис и освободить пул соединений при остановке
    """
    config = RoadmapConfig.from_env()
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(config.files_dir)
    app.state.roadmap_service = RoadmapService(
        engine, roadmap_stores, files, config.max_image_bytes
    )
    try:
        yield
    finally:
        await engine.dispose()


get_roadmap_service = state_dependency("roadmap_service", RoadmapService)
RoadmapServiceDependency = Annotated[RoadmapService, Depends(get_roadmap_service)]

router = APIRouter(prefix="/roadmap", tags=["Roadmap"])


def found(exists: bool) -> OperationStatus:
    """
    Ответ об успешной операции или 404, если записи нет
    """
    if not exists:
        raise HTTPException(HTTPStatus.NOT_FOUND, TASK_NOT_FOUND)
    return OK


@router.get("")
async def read_roadmap(service: RoadmapServiceDependency) -> Roadmap:
    """
    Получить сервисы и все планы и баги по порядку
    """
    return await service.read()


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


@router.patch("/tasks/{task_id}")
async def update_task(
    task_id: UUID, record: UpdateTask, service: RoadmapServiceDependency
) -> OperationStatus:
    """
    Изменить текст, отметку «сделано», сервис или место записи
    """
    return found(await service.update(task_id, record))


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить запись
    """
    return found(await service.delete(task_id))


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
    content = await service.image_content(image_id)
    if content is None:
        raise HTTPException(HTTPStatus.NOT_FOUND, IMAGE_NOT_FOUND)
    return FileResponse(content.path, media_type=content.content_type)


@router.delete("/images/{image_id}")
async def delete_image(image_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить скриншот
    """
    if not await service.delete_image(image_id):
        raise HTTPException(HTTPStatus.NOT_FOUND, IMAGE_NOT_FOUND)
    return OK


async def task_not_found_response(request: Request, exc: Exception) -> JSONResponse:
    """
    404: скриншот прикрепляют к записи, которой нет
    """
    return JSONResponse(status_code=HTTPStatus.NOT_FOUND, content={"detail": TASK_NOT_FOUND})


async def too_many_images_response(request: Request, exc: Exception) -> JSONResponse:
    """
    409: у записи уже предельное число скриншотов
    """
    return JSONResponse(status_code=HTTPStatus.CONFLICT, content={"detail": TOO_MANY_IMAGES})


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(UploadError, upload_error_response)
app.add_exception_handler(TaskNotFoundError, task_not_found_response)
app.add_exception_handler(TooManyImagesError, too_many_images_response)
install_monitoring(app, Service.ROADMAP)
app.include_router(health_router(Service.ROADMAP))
app.include_router(router)
