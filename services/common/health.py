"""
Общий маршрут проверки работающего сервиса
"""

from collections.abc import Callable
from http import HTTPStatus

from fastapi import APIRouter, HTTPException, Request

from services.common.constant.enums import Status
from services.common.schemas.response import HealthResponse


def health_router(name: str, ready: Callable[[Request], bool] | None = None) -> APIRouter:
    """
    Создаёт маршрут с дополнительной проверкой фоновой задачи
    """
    router = APIRouter()

    @router.get("/health")
    async def health(request: Request) -> HealthResponse:
        """
        Возвращает состояние сервиса
        """
        if ready and not ready(request):
            raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, "Фоновая обработка недоступна")
        return HealthResponse(status=Status.OK, service=name)

    return router
