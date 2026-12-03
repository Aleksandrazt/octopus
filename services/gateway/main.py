"""
Точка входа в приложение Gateway
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI

from services.common.config import service_urls
from services.common.health import health_router
from services.gateway.dependencies import GatewayDependencies
from services.gateway.routes import router
from services.gateway.service_name import Service
from services.gateway.services_health import router as services_health_router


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
app.include_router(services_health_router)
app.include_router(health_router("gateway"))
