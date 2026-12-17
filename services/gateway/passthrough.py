"""
Объявление маршрутов Gateway, которые без изменений передаются в сервис
"""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from http import HTTPStatus

from fastapi import APIRouter, Request, Response

from services.gateway.dependencies import Dependencies
from services.gateway.proxy import forward_request, stream_request
from services.gateway.service_name import Service


@dataclass(frozen=True, slots=True)
class Route:
    """
    Путь и методы, которые Gateway открывает для сервиса

    Путь в сервисе совпадает с путём в Gateway. timeout задаёт бюджет ответа
    для долгих операций, например запросов к AI. stream передаёт
    тело запроса и ответа потоком: так идут большие файлы, например видео дневника.
    """

    path: str
    methods: tuple[str, ...]
    status_code: HTTPStatus = HTTPStatus.OK
    timeout: Callable[[], float] | None = None
    stream: bool = False


def forwarder(service: Service, route: Route) -> Callable[[Request, Dependencies], object]:
    """
    Создать обработчик, передающий запрос в сервис с бюджетом маршрута
    """

    async def forward(request: Request, dependencies: Dependencies) -> Response:
        """
        Передаёт запрос и возвращает фактический статус и тело сервиса
        """
        timeout = route.timeout() if route.timeout is not None else None
        if route.stream:
            return await stream_request(
                request, dependencies, request.url.path, service, timeout=timeout
            )
        return await forward_request(
            request, dependencies, request.url.path, service, timeout=timeout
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
