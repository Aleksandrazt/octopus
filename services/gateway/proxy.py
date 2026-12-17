"""
Передача запросов Gateway в сервисы
"""

from contextlib import AbstractContextManager
from http import HTTPStatus
from typing import Final

import httpx
from fastapi import HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask
from starlette.datastructures import Headers

from services.common.errors import transport_errors
from services.gateway.dependencies import GatewayDependencies
from services.gateway.service_name import Service

FORWARDED_REQUEST_HEADERS: Final = ("content-type",)
# cache-control сохраняет no-store у ответов с открытыми значениями секретов
FORWARDED_RESPONSE_HEADERS: Final = ("content-type", "location", "cache-control")
# Потоковые маршруты передают файлы: размер и диапазоны нужны для перемотки видео
STREAMED_REQUEST_HEADERS: Final = (
    *FORWARDED_REQUEST_HEADERS,
    "content-length",
    "range",
    "if-range",
)
STREAMED_RESPONSE_HEADERS: Final = (
    *FORWARDED_RESPONSE_HEADERS,
    "content-length",
    "content-range",
    "accept-ranges",
    "etag",
    "last-modified",
    # Имя файла при скачивании архива или установщика
    "content-disposition",
)


def _pick(headers: httpx.Headers | Headers, names: tuple[str, ...]) -> dict[str, str]:
    """
    Выбрать из заголовков только перечисленные
    """
    return {name: headers[name] for name in names if name in headers}


def _service_url(dependencies: GatewayDependencies, service: Service, path: str) -> str:
    """
    Собрать адрес сервиса или ответить 503, если адрес не настроен
    """
    base = dependencies.urls.get(service)
    if not base:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, "Адрес сервиса не настроен")
    return base.rstrip("/") + path


def _transport_errors() -> AbstractContextManager[None]:
    """
    Перевести ошибки соединения с сервисом в ответы Gateway
    """
    return transport_errors(
        unavailable="Сервис недоступен", timeout="Истекло время ожидания сервиса"
    )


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
    url = _service_url(dependencies, service, path)
    content = await request.body()
    with _transport_errors():
        upstream = await dependencies.client.request(
            request.method,
            url,
            params=tuple(request.query_params.multi_items()),
            content=content,
            headers=_pick(request.headers, FORWARDED_REQUEST_HEADERS),
            **({"timeout": timeout} if timeout is not None else {}),
        )
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=_pick(upstream.headers, FORWARDED_RESPONSE_HEADERS),
    )


async def stream_request(
    request: Request,
    dependencies: GatewayDependencies,
    path: str,
    service: Service,
    *,
    timeout: float | None = None,
) -> StreamingResponse:
    """
    Передаёт запрос и ответ сервиса потоком, не держа файл в памяти Gateway

    Сохраняет заголовки размера и диапазона, поэтому видео можно перематывать.
    timeout задаёт ожидание ответа после отправки тела, например пока сервис
    разбирает загруженный фильм.
    """
    upstream_request = dependencies.client.build_request(
        request.method,
        _service_url(dependencies, service, path),
        params=tuple(request.query_params.multi_items()),
        content=request.stream(),
        headers=_pick(request.headers, STREAMED_REQUEST_HEADERS),
        **({"timeout": timeout} if timeout is not None else {}),
    )
    with _transport_errors():
        upstream = await dependencies.client.send(upstream_request, stream=True)
    return StreamingResponse(
        upstream.aiter_raw(),
        status_code=upstream.status_code,
        headers=_pick(upstream.headers, STREAMED_RESPONSE_HEADERS),
        background=BackgroundTask(upstream.aclose),
    )
