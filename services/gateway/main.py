"""
Точка входа в приложение Gateway
"""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from os import environ
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Request

from services.common.constant.enums import Status
from services.common.schemas.response import HealthResponse, OperationStatus
from services.gateway.utils.constant import Service
from services.gateway.utils.service_health import get_health


@dataclass(frozen=True)
class GatewayDependencies:
    """
    HTTP-клиент и адреса сервисов на время работы Gateway
    """

    client: httpx.AsyncClient
    urls: dict[Service, str]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Загрузить адреса сервисов и управлять общим HTTP-клиентом
    """
    urls = {service: environ[f"{service.name}_URL"] for service in Service}
    async with httpx.AsyncClient(timeout=2.0) as client:
        app.state.dependencies = GatewayDependencies(client, urls)
        yield


async def get_dependencies(request: Request) -> GatewayDependencies:
    """
    Получить зависимости текущего приложения Gateway
    """
    return request.app.state.dependencies


app = FastAPI(lifespan=lifespan)


@app.get("/health")
async def health() -> HealthResponse:
    """
    Проверка что сервис работает
    """
    return HealthResponse(status="ok", service="gateway")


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
            for service in Service
        )
    )
    return {
        "gateway": OperationStatus(status=Status.OK),
        **dict(zip(Service, statuses, strict=True)),
    }
