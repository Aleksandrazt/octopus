"""
Общие зависимости маршрутов Gateway
"""

from dataclasses import dataclass
from typing import Annotated

import httpx
from fastapi import Depends

from services.common.dependencies import state_dependency
from services.gateway.service_name import Service


@dataclass(frozen=True, slots=True)
class GatewayDependencies:
    """
    HTTP-клиент и адреса сервисов на время работы Gateway
    """

    client: httpx.AsyncClient
    urls: dict[Service, str]


get_dependencies = state_dependency("dependencies", GatewayDependencies)

Dependencies = Annotated[GatewayDependencies, Depends(get_dependencies)]
