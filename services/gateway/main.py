"""
Точка входа в приложение Gateway
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Final

import httpx
from fastapi import FastAPI

from services.common.config import service_urls
from services.common.errors import IntegrationError, integration_error_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.gateway.dependencies import GatewayDependencies
from services.gateway.monitoring import router as monitoring_router
from services.gateway.routes import router
from services.gateway.service_name import GATEWAY, Service
from services.gateway.services_health import router as services_health_router

SERVICE_REQUEST_SECONDS: Final = 2.0


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Загрузить адреса сервисов и управлять общим HTTP-клиентом
    """
    urls = service_urls(Service)
    async with httpx.AsyncClient(timeout=SERVICE_REQUEST_SECONDS) as client:
        app.state.dependencies = GatewayDependencies(client, urls)
        yield


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrationError, integration_error_response)
app.include_router(router)
app.include_router(services_health_router)
app.include_router(monitoring_router)
install_monitoring(app, GATEWAY)
app.include_router(health_router(GATEWAY))
