"""
Наблюдение за сервисами через Gateway: сводка нагрузки всех сервисов и журнал одного
"""

import asyncio
from http import HTTPStatus
from typing import Annotated, Final

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ValidationError

from services.common.monitoring import LogEntry, LogQuery, ServiceJournal, ServiceSnapshot
from services.gateway.dependencies import Dependencies, GatewayDependencies
from services.gateway.proxy import forward_request
from services.gateway.service_name import GATEWAY, Service

router = APIRouter(prefix="/monitoring", tags=["Monitoring"])
UNKNOWN_SERVICE: Final = "Такого сервиса нет"


class ServiceState(BaseModel):
    """
    Сервис в сводке: снимок нагрузки или причина, по которой его нет
    """

    service: str
    snapshot: ServiceSnapshot | None = None
    error: str | None = None


def own_journal(request: Request) -> ServiceJournal:
    """
    Журнал самого Gateway
    """
    return request.app.state.journal_monitor


async def service_state(
    dependencies: GatewayDependencies, service: Service, url: str
) -> ServiceState:
    """
    Снимок нагрузки сервиса; недоступный или старый сервис отмечается ошибкой
    """
    try:
        response = await dependencies.client.get(
            f"{url.rstrip('/')}/monitoring", headers=dependencies.headers_for(service)
        )
        response.raise_for_status()
        return ServiceState(
            service=service, snapshot=ServiceSnapshot.model_validate_json(response.content)
        )
    except httpx.RequestError:
        return ServiceState(service=service, error="Сервис недоступен")
    except httpx.HTTPStatusError:
        return ServiceState(service=service, error="Сервис не отдаёт данные наблюдения")
    except ValidationError:
        return ServiceState(service=service, error="Непонятный ответ сервиса")


@router.get("/services")
async def services(request: Request, dependencies: Dependencies) -> list[ServiceState]:
    """
    Нагрузка, память и ошибки Gateway и всех подключённых сервисов
    """
    states = await asyncio.gather(
        *(service_state(dependencies, service, url) for service, url in dependencies.urls.items())
    )
    return [ServiceState(service=GATEWAY, snapshot=own_journal(request).snapshot()), *states]


@router.get("/services/{service}/log", response_model=list[LogEntry])
async def service_log(
    service: str,
    request: Request,
    dependencies: Dependencies,
    query: Annotated[LogQuery, Query()],
) -> Response | list[LogEntry]:
    """
    Журнал запросов и событий сервиса под отбор, сначала новые
    """
    if service == GATEWAY:
        return own_journal(request).entries(query)
    try:
        target = Service(service)
    except ValueError:
        raise HTTPException(HTTPStatus.NOT_FOUND, UNKNOWN_SERVICE) from None
    return await forward_request(request, dependencies, "/monitoring/log", target)
