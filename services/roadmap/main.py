"""
Сервис планов проекта: части, разделы и пункты с состоянием и приоритетом
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.health import health_router
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.roadmap.config import roadmap_file
from services.roadmap.db.repository import roadmap_stores
from services.roadmap.schema import (
    CreateItem,
    CreatePart,
    CreateSection,
    ImportResult,
    Roadmap,
    RoadmapExport,
    UpdateItem,
    UpdatePart,
    UpdateSection,
)
from services.roadmap.service import (
    DocumentInvalid,
    ParentNotFound,
    RoadmapService,
    RoadmapUnavailable,
)

PART_NOT_FOUND: Final = "Часть не найдена"
SECTION_NOT_FOUND: Final = "Раздел не найден"
ITEM_NOT_FOUND: Final = "Пункт не найден"
OK: Final = OperationStatus(status=Status.OK)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис планов и освободить пул соединений при остановке
    """
    engine = DatabaseEngine(database_url())
    app.state.roadmap_service = RoadmapService(engine, roadmap_stores, roadmap_file())
    try:
        yield
    finally:
        await engine.dispose()


get_roadmap_service = state_dependency("roadmap_service", RoadmapService)
RoadmapServiceDependency = Annotated[RoadmapService, Depends(get_roadmap_service)]

router = APIRouter(prefix="/roadmap", tags=["Roadmap"])


def found(exists: bool, message: str) -> OperationStatus:
    """
    Ответ об успешной операции или 404, если записи нет
    """
    if not exists:
        raise HTTPException(HTTPStatus.NOT_FOUND, message)
    return OK


@router.get("")
async def read_roadmap(service: RoadmapServiceDependency) -> Roadmap:
    """
    Получить все планы по порядку
    """
    return await service.read()


@router.post("/import")
async def import_document(service: RoadmapServiceDependency) -> ImportResult:
    """
    Перенести планы из docs/progress.md, если в базе их ещё нет
    """
    return await service.import_document()


@router.get("/export")
async def export(service: RoadmapServiceDependency) -> RoadmapExport:
    """
    Выгрузить планы в Markdown для docs/progress.md
    """
    return RoadmapExport(markdown=await service.export())


@router.post("/parts", status_code=HTTPStatus.CREATED)
async def create_part(record: CreatePart, service: RoadmapServiceDependency) -> CreatedRecord:
    """
    Добавить часть
    """
    return CreatedRecord(id=await service.create_part(record))


@router.patch("/parts/{part_id}")
async def update_part(
    part_id: UUID, record: UpdatePart, service: RoadmapServiceDependency
) -> OperationStatus:
    """
    Переименовать или переставить часть
    """
    return found(await service.update_part(part_id, record), PART_NOT_FOUND)


@router.delete("/parts/{part_id}")
async def delete_part(part_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить часть с разделами и пунктами
    """
    return found(await service.delete_part(part_id), PART_NOT_FOUND)


@router.post("/sections", status_code=HTTPStatus.CREATED)
async def create_section(record: CreateSection, service: RoadmapServiceDependency) -> CreatedRecord:
    """
    Добавить раздел в часть
    """
    return CreatedRecord(id=await service.create_section(record))


@router.patch("/sections/{section_id}")
async def update_section(
    section_id: UUID, record: UpdateSection, service: RoadmapServiceDependency
) -> OperationStatus:
    """
    Переименовать, переставить или перенести раздел
    """
    return found(await service.update_section(section_id, record), SECTION_NOT_FOUND)


@router.delete("/sections/{section_id}")
async def delete_section(section_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить раздел с пунктами
    """
    return found(await service.delete_section(section_id), SECTION_NOT_FOUND)


@router.post("/items", status_code=HTTPStatus.CREATED)
async def create_item(record: CreateItem, service: RoadmapServiceDependency) -> CreatedRecord:
    """
    Добавить пункт в раздел
    """
    return CreatedRecord(id=await service.create_item(record))


@router.patch("/items/{item_id}")
async def update_item(
    item_id: UUID, record: UpdateItem, service: RoadmapServiceDependency
) -> OperationStatus:
    """
    Изменить текст, состояние, приоритет или место пункта
    """
    return found(await service.update_item(item_id, record), ITEM_NOT_FOUND)


@router.delete("/items/{item_id}")
async def delete_item(item_id: UUID, service: RoadmapServiceDependency) -> OperationStatus:
    """
    Удалить пункт
    """
    return found(await service.delete_item(item_id), ITEM_NOT_FOUND)


async def unprocessable_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Запрос ссылается на несуществующую часть или раздел, либо документ не переносится
    """
    return JSONResponse(status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": str(exc)})


async def document_unavailable_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Документ для переноса не читается
    """
    return JSONResponse(status_code=HTTPStatus.SERVICE_UNAVAILABLE, content={"detail": str(exc)})


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(ParentNotFound, unprocessable_response)
app.add_exception_handler(DocumentInvalid, unprocessable_response)
app.add_exception_handler(RoadmapUnavailable, document_unavailable_response)
app.include_router(health_router(Service.ROADMAP))
app.include_router(router)
