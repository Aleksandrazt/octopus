"""
Общие зависимости маршрутов Gateway
"""

from dataclasses import dataclass
from typing import Annotated

import httpx
from fastapi import Depends, Request

from services.gateway.utils.constant import Service


@dataclass(frozen=True)
class GatewayDependencies:
    """
    HTTP-клиент и адреса сервисов на время работы Gateway
    """

    client: httpx.AsyncClient
    urls: dict[Service, str]


async def get_dependencies(request: Request) -> GatewayDependencies:
    """
    Получить зависимости текущего приложения Gateway
    """
    return request.app.state.dependencies


Dependencies = Annotated[GatewayDependencies, Depends(get_dependencies)]
