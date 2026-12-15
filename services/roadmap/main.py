"""
Сервис планов проекта: что сделано, что в работе и что впереди
"""

from http import HTTPStatus
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, HTTPException

from services.common.constant.enums import Service
from services.common.health import health_router
from services.roadmap.config import roadmap_file
from services.roadmap.schema import Roadmap
from services.roadmap.service import RoadmapService, RoadmapUnavailable


def get_roadmap_service() -> RoadmapService:
    """
    Сервис чтения документа по пути из настроек
    """
    return RoadmapService(roadmap_file())


RoadmapServiceDependency = Annotated[RoadmapService, Depends(get_roadmap_service)]

router = APIRouter(prefix="/roadmap", tags=["Roadmap"])


@router.get("")
async def read_roadmap(service: RoadmapServiceDependency) -> Roadmap:
    """
    Получить планы проекта, разобранные из документа
    """
    try:
        return service.read()
    except RoadmapUnavailable as error:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, str(error)) from error


app = FastAPI()
app.include_router(health_router(Service.ROADMAP))
app.include_router(router)
