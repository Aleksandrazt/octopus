"""
Общие зависимости маршрутов Gateway
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Annotated

import httpx
from fastapi import Depends

from services.common.dependencies import state_dependency
from services.gateway.service_name import Service
from services.gateway.settings import DEFAULT_MAX_BODY_BYTES


@dataclass(frozen=True, slots=True)
class GatewayDependencies:
    """
    HTTP-клиент и адреса сервисов на время работы Gateway

    service_headers добавляются к каждому запросу в сервис (например, токен Credentials),
    max_body_bytes ограничивает тело запроса, если маршрут не задаёт свой предел.
    """

    client: httpx.AsyncClient
    urls: dict[Service, str]
    service_headers: Mapping[Service, Mapping[str, str]] = field(default_factory=dict)
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES

    def headers_for(self, service: Service) -> Mapping[str, str]:
        """
        Заголовки, которые Gateway добавляет к запросам в сервис
        """
        return self.service_headers.get(service, {})


get_dependencies = state_dependency("dependencies", GatewayDependencies)

Dependencies = Annotated[GatewayDependencies, Depends(get_dependencies)]
