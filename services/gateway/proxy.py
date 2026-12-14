"""
Передача запросов Gateway в сервисы
"""

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException, Request, Response

from services.common.errors import transport_errors
from services.gateway.dependencies import GatewayDependencies
from services.gateway.service_name import Service

FORWARDED_REQUEST_HEADERS: Final = ("content-type",)
# cache-control сохраняет no-store у ответов с открытыми значениями секретов
FORWARDED_RESPONSE_HEADERS: Final = ("content-type", "location", "cache-control")


async def forward_request(
    request: Request,
    dependencies: GatewayDependencies,
    path: str,
    service: Service,
    *,
    timeout: float | None = None,
) -> Response:
    """
    Передаёт запрос в сервис и сохраняет статус и тело ответа

    Ошибки транспорта переводятся в IntegrationError, которую обрабатывает приложение.
    """
    base = dependencies.urls.get(service)
    if not base:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, "Адрес сервиса не настроен")
    url = base.rstrip("/") + path
    headers = {
        name: request.headers[name] for name in FORWARDED_REQUEST_HEADERS if name in request.headers
    }
    content = await request.body()
    with transport_errors(
        unavailable="Сервис недоступен", timeout="Истекло время ожидания сервиса"
    ):
        upstream = await dependencies.client.request(
            request.method,
            url,
            params=tuple(request.query_params.multi_items()),
            content=content,
            headers=headers,
            **({"timeout": timeout} if timeout is not None else {}),
        )
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers={
            name: upstream.headers[name]
            for name in FORWARDED_RESPONSE_HEADERS
            if name in upstream.headers
        },
    )
