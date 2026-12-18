"""
Объявление маршрутов Gateway, которые без изменений передаются в сервис
"""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from http import HTTPStatus
from typing import Final

from fastapi import APIRouter, HTTPException, Request, Response

from services.gateway.dependencies import Dependencies
from services.gateway.proxy import forward_request, stream_request
from services.gateway.service_name import Service

GET: Final = ("GET",)
POST: Final = ("POST",)
PATCH: Final = ("PATCH",)
PUT: Final = ("PUT",)
DELETE: Final = ("DELETE",)
CREATED: Final = HTTPStatus.CREATED
ACCEPTED: Final = HTTPStatus.ACCEPTED
# Сегменты «.» и «..» после нормализации URL меняют путь в сервисе: такие параметры не передаются
DOT_SEGMENTS: Final = frozenset({"", ".", ".."})
NOT_FOUND: Final = "Not Found"


@dataclass(frozen=True, slots=True)
class Route:
    """
    Путь и методы, которые Gateway открывает для сервиса

    Путь в сервисе совпадает с путём в Gateway. timeout задаёт бюджет ответа
    для долгих операций, например чтения задач Битрикс24. stream передаёт
    тело запроса и ответа потоком: так идут большие файлы, например видео дневника.
    max_body_bytes — предел тела запроса, согласованный с пределом сервиса; без него
    действует общий предел Gateway.
    """

    path: str
    methods: tuple[str, ...]
    status_code: HTTPStatus = HTTPStatus.OK
    timeout: Callable[[], float] | None = None
    stream: bool = False
    max_body_bytes: int | None = None


def crud_routes(prefix: str) -> list[Route]:
    """
    Стандартные маршруты списка, создания, чтения, изменения и массового удаления
    """
    return [
        Route(prefix, GET),
        Route(prefix, POST, CREATED),
        Route(f"{prefix}/bulk-delete", POST),
        Route(f"{prefix}/{{record_id}}", GET),
        Route(f"{prefix}/{{record_id}}", PATCH),
    ]


def reject_dot_segments(request: Request) -> None:
    """
    Ответить 404, если параметр пути пустой или равен «.» или «..»
    """
    if any(str(value) in DOT_SEGMENTS for value in request.path_params.values()):
        raise HTTPException(HTTPStatus.NOT_FOUND, NOT_FOUND)


def forwarder(service: Service, route: Route) -> Callable[[Request, Dependencies], object]:
    """
    Создать обработчик, передающий запрос в сервис с бюджетом маршрута
    """

    async def forward(request: Request, dependencies: Dependencies) -> Response:
        """
        Передаёт запрос и возвращает фактический статус и тело сервиса
        """
        reject_dot_segments(request)
        send = stream_request if route.stream else forward_request
        return await send(
            request,
            dependencies,
            request.url.path,
            service,
            timeout=route.timeout() if route.timeout is not None else None,
            max_body_bytes=route.max_body_bytes,
        )

    return forward


def service_router(service: Service, tag: str, routes: Iterable[Route]) -> APIRouter:
    """
    Зарегистрировать таблицу маршрутов одного сервиса
    """
    router = APIRouter(tags=[tag])
    for route in routes:
        router.add_api_route(
            route.path,
            forwarder(service, route),
            methods=list(route.methods),
            status_code=route.status_code,
            name=f"{service.value}:{' '.join(route.methods)} {route.path}",
        )
    return router
