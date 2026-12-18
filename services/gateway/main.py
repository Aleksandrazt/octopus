"""
Точка входа в приложение Gateway
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Final

import httpx
from fastapi import FastAPI
from starlette.middleware.trustedhost import TrustedHostMiddleware

from services.common.config import service_urls
from services.common.errors import IntegrationError, integration_error_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.gateway.dependencies import GatewayDependencies
from services.gateway.monitoring import router as monitoring_router
from services.gateway.routes import router
from services.gateway.security import OriginGuardMiddleware, SecurityHeadersMiddleware
from services.gateway.service_name import GATEWAY, Service
from services.gateway.services_health import router as services_health_router
from services.gateway.settings import GatewaySettings

SERVICE_REQUEST_SECONDS: Final = 2.0


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Загрузить адреса сервисов и управлять общим HTTP-клиентом
    """
    urls = service_urls(Service)
    config: GatewaySettings = app.state.settings
    async with httpx.AsyncClient(timeout=SERVICE_REQUEST_SECONDS) as client:
        app.state.dependencies = GatewayDependencies(
            client, urls, config.service_headers, config.max_body_bytes
        )
        yield


settings = GatewaySettings.from_env()
app = FastAPI(lifespan=lifespan, **settings.docs_urls())
app.state.settings = settings
app.add_exception_handler(IntegrationError, integration_error_response)
app.include_router(router)
app.include_router(services_health_router)
app.include_router(monitoring_router)
install_monitoring(app, GATEWAY)
app.include_router(health_router(GATEWAY))
# Последняя добавленная прослойка внешняя: сначала Host, затем источник запроса
app.add_middleware(OriginGuardMiddleware, allowed_hosts=settings.allowed_hosts)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))
app.add_middleware(SecurityHeadersMiddleware)
