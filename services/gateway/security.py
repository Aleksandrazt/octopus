"""
ASGI-прослойки защиты Gateway: проверка источника изменяющих запросов и защитные заголовки

Вместе с проверкой Host (TrustedHostMiddleware) закрывают DNS rebinding и запросы
с чужих сайтов: браузер на чужом origin не может изменить данные через Gateway.
"""

from collections.abc import Collection, Mapping
from http import HTTPStatus
from typing import Final
from urllib.parse import urlsplit

from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Методы, которые меняют данные: их нельзя присылать со страниц чужих сайтов
UNSAFE_METHODS: Final = frozenset({"POST", "PUT", "PATCH", "DELETE"})
CROSS_SITE: Final = "cross-site"
FOREIGN_ORIGIN: Final = "Запрос с чужого сайта отклонён"
SECURITY_HEADERS: Final = {"x-content-type-options": "nosniff"}


def is_trusted_source(headers: Mapping[str, str], allowed_hosts: Collection[str]) -> bool:
    """
    Пришёл ли запрос со страницы приложения или не из браузера

    Браузер помечает запрос с чужого сайта Sec-Fetch-Site: cross-site и присылает Origin.
    Запросы сервисов и curl идут без Origin и пропускаются.
    """
    if headers.get("sec-fetch-site") == CROSS_SITE:
        return False
    origin = headers.get("origin")
    return origin is None or urlsplit(origin).hostname in allowed_hosts


class OriginGuardMiddleware:
    """
    Отклоняет изменяющие запросы со страниц чужих сайтов ответом 403
    """

    def __init__(self, app: ASGIApp, allowed_hosts: Collection[str]) -> None:
        """
        Обернуть приложение и запомнить допустимые имена хоста
        """
        self._app = app
        self._allowed_hosts = frozenset(allowed_hosts)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """
        Пропустить запрос дальше или ответить 403
        """
        if (
            scope["type"] == "http"
            and scope["method"] in UNSAFE_METHODS
            and not is_trusted_source(Headers(scope=scope), self._allowed_hosts)
        ):
            response = JSONResponse({"detail": FOREIGN_ORIGIN}, HTTPStatus.FORBIDDEN)
            await response(scope, receive, send)
            return
        await self._app(scope, receive, send)


class SecurityHeadersMiddleware:
    """
    Добавляет защитные заголовки ко всем ответам, в том числе переданным из сервисов
    """

    def __init__(self, app: ASGIApp) -> None:
        """
        Обернуть приложение
        """
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """
        Дописать заголовки в начало ответа
        """
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                message["headers"] = list(message.get("headers", []))
                headers = MutableHeaders(raw=message["headers"])
                for name, value in SECURITY_HEADERS.items():
                    headers.setdefault(name, value)
            await send(message)

        await self._app(scope, receive, send_with_headers)
