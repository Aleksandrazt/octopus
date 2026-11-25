"""
Точка входа в приложение Gateway
"""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI

from services.common.config import service_urls
from services.common.constant.enums import Status
from services.common.health import health_router
from services.common.schemas.response import OperationStatus
from services.gateway.dependencies import GatewayDependencies, get_dependencies
from services.gateway.routes import router
from services.gateway.utils.constant import Service
from services.gateway.utils.service_health import get_health


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Загрузить адреса сервисов и управлять общим HTTP-клиентом
    """
    urls = service_urls(Service)
    async with httpx.AsyncClient(timeout=2.0) as client:
        app.state.dependencies = GatewayDependencies(client, urls)
        yield


app = FastAPI(lifespan=lifespan)
app.include_router(router)
app.include_router(health_router("gateway"))


@app.get("/check_all_services", response_model_exclude_none=True)
async def check_all_services(
    dependencies: Annotated[GatewayDependencies, Depends(get_dependencies)],
) -> dict[str, OperationStatus]:
    """
    Проверка состояния всех сервисов
    """
    statuses = await asyncio.gather(
        *(
            get_health(dependencies.client, service, dependencies.urls[service])
            for service in dependencies.urls
        )
    )
    return {
        "gateway": OperationStatus(status=Status.OK),
        **dict(zip(dependencies.urls, statuses, strict=True)),
    }
