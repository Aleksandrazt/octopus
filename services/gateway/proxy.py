"""
Передача запросов Gateway в сервисы
"""

from collections.abc import AsyncIterator, Mapping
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

# Authorization браузера не передаётся: токен сервиса добавляет сам Gateway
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
    "content-disposition",
)
CONTENT_LENGTH: Final = "content-length"
BODY_TOO_LARGE: Final = "Тело запроса больше допустимого размера"


def _pick(headers: httpx.Headers | Headers, names: tuple[str, ...]) -> dict[str, str]:
    """
    Выбрать из заголовков только перечисленные
    """
    return {name: headers[name] for name in names if name in headers}


def _request_headers(
    request: Request,
    dependencies: GatewayDependencies,
    service: Service,
    names: tuple[str, ...],
) -> dict[str, str]:
    """
    Заголовки запроса в сервис: разрешённые заголовки клиента и заголовки самого Gateway
    """
    return {**_pick(request.headers, names), **dependencies.headers_for(service)}


def _body_too_large() -> HTTPException:
    """
    Ошибка 413 для тела запроса сверх предела маршрута
    """
    return HTTPException(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, BODY_TOO_LARGE)


def _check_declared_size(headers: Mapping[str, str], limit: int) -> None:
    """
    Отклонить запрос, если объявленный размер тела больше предела
    """
    declared = headers.get(CONTENT_LENGTH, "")
    if declared.isdigit() and int(declared) > limit:
        raise _body_too_large()


async def _limited_stream(request: Request, limit: int) -> AsyncIterator[bytes]:
    """
    Тело запроса частями; оборвать передачу, если частей пришло больше предела

    Защищает и от запросов без Content-Length (chunked), у которых размер не объявлен.
    """
    received = 0
    async for chunk in request.stream():
        received += len(chunk)
        if received > limit:
            raise _body_too_large()
        yield chunk


async def read_limited_body(request: Request, limit: int) -> bytes:
    """
    Прочитать тело запроса целиком, не держа в памяти больше предела
    """
    _check_declared_size(request.headers, limit)
    return b"".join([chunk async for chunk in _limited_stream(request, limit)])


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
    max_body_bytes: int | None = None,
) -> Response:
    """
    Передаёт запрос в сервис и сохраняет статус и тело ответа

    Тело читается в память, поэтому больше max_body_bytes (по умолчанию — общего предела
    Gateway) не принимается. Ошибки транспорта переводятся в IntegrationError, которую
    обрабатывает приложение.
    """
    url = _service_url(dependencies, service, path)
    content = await read_limited_body(request, max_body_bytes or dependencies.max_body_bytes)
    with _transport_errors():
        upstream = await dependencies.client.request(
            request.method,
            url,
            params=tuple(request.query_params.multi_items()),
            content=content,
            headers=_request_headers(request, dependencies, service, FORWARDED_REQUEST_HEADERS),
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
    max_body_bytes: int | None = None,
) -> StreamingResponse:
    """
    Передаёт запрос и ответ сервиса потоком, не держа файл в памяти Gateway

    Сохраняет заголовки размера и диапазона, поэтому видео можно перематывать.
    timeout задаёт ожидание ответа после отправки тела, например пока сервис
    разбирает загруженный фильм. Тело больше max_body_bytes обрывается ответом 413.
    """
    limit = max_body_bytes or dependencies.max_body_bytes
    _check_declared_size(request.headers, limit)
    upstream_request = dependencies.client.build_request(
        request.method,
        _service_url(dependencies, service, path),
        params=tuple(request.query_params.multi_items()),
        content=_limited_stream(request, limit),
        headers=_request_headers(request, dependencies, service, STREAMED_REQUEST_HEADERS),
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
