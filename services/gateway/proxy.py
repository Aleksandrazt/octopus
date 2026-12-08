"""
Передача запросов Gateway в сервисы
"""

import httpx
from fastapi import HTTPException, Request, Response

from services.common.errors import http_error
from services.gateway.dependencies import GatewayDependencies
from services.gateway.service_name import Service


@http_error((httpx.RequestError,), 503, "Сервис недоступен")
@http_error((httpx.TimeoutException,), 504, "Истекло время ожидания сервиса")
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
    """
    base = dependencies.urls.get(service)
    if not base:
        raise HTTPException(503, "Адрес сервиса не настроен")
    url = base.rstrip("/") + path
    headers = {name: request.headers[name] for name in ("content-type",) if name in request.headers}
    upstream = await dependencies.client.request(
        request.method,
        url,
        params=tuple(request.query_params.multi_items()),
        content=await request.body(),
        headers=headers,
        **({"timeout": timeout} if timeout is not None else {}),
    )
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers={
            name: upstream.headers[name]
            for name in ("content-type", "location")
            if name in upstream.headers
        },
    )
