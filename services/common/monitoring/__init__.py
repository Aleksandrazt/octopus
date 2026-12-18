"""
Наблюдение за сервисом: журнал запросов и событий, нагрузка и память

install_monitoring подключает к приложению прослойку, которая пишет каждый запрос в
журнал, перехватчик logging и маршруты /monitoring и /monitoring/log.
"""

import logging
import time
from typing import Annotated, Final

from fastapi import APIRouter, FastAPI, Query, Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from services.common.monitoring.journal import OWN_LOGGERS, JournalHandler, ServiceJournal
from services.common.monitoring.schema import (
    LogEntry,
    LogKind,
    LogLevel,
    LogQuery,
    ServiceSnapshot,
)

__all__ = [
    "LogEntry",
    "LogKind",
    "LogLevel",
    "LogQuery",
    "ServiceJournal",
    "ServiceSnapshot",
    "install_monitoring",
    "monitoring_router",
]

MONITORING_PATH: Final = "/monitoring"
# Служебные маршруты не засоряют журнал запросов
QUIET_PATHS: Final = ("/health", MONITORING_PATH)
# Длинный путь с параметрами в журнале обрезается
PATH_LENGTH: Final = 300
SERVER_ERROR: Final = 500
MILLISECONDS: Final = 1000
logger = logging.getLogger(__name__)


class JournalMiddleware:
    """
    ASGI-прослойка: время и код ответа каждого HTTP-запроса; потоковые ответы не ломает
    """

    def __init__(self, app: ASGIApp, journal: ServiceJournal) -> None:
        """
        Обернуть приложение и запомнить журнал
        """
        self._app = app
        self._journal = journal

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """
        Пропустить запрос и записать его итог, а необработанное исключение — ошибкой
        """
        path: str = scope.get("path", "")
        if scope["type"] != "http" or path.startswith(QUIET_PATHS):
            await self._app(scope, receive, send)
            return
        started = time.perf_counter()
        status = SERVER_ERROR

        async def remember_status(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self._app(scope, receive, remember_status)
        except Exception as error:
            self._journal.event(LogLevel.ERROR, f"{path}: {type(error).__name__}: {error}")
            raise
        finally:
            query = scope.get("query_string", b"").decode("latin-1")
            target = f"{path}?{query}" if query else path
            elapsed = (time.perf_counter() - started) * MILLISECONDS
            self._journal.request(scope["method"], target[:PATH_LENGTH], status, elapsed)


def monitoring_router() -> APIRouter:
    """
    Маршруты снимка нагрузки и журнала сервиса
    """
    router = APIRouter(prefix=MONITORING_PATH, tags=["Monitoring"])

    @router.get("")
    async def snapshot(request: Request) -> ServiceSnapshot:
        """
        Нагрузка, память и время ответа сервиса
        """
        return request.app.state.journal_monitor.snapshot()

    @router.get("/log")
    async def log(request: Request, query: Annotated[LogQuery, Query()]) -> list[LogEntry]:
        """
        Записи журнала под отбор, сначала новые
        """
        return request.app.state.journal_monitor.entries(query)

    return router


def install_monitoring(app: FastAPI, service: str) -> ServiceJournal:
    """
    Подключить журнал к приложению и вернуть его, чтобы сервис мог писать свои события
    """
    journal = ServiceJournal(service)
    app.state.journal_monitor = journal
    app.add_middleware(JournalMiddleware, journal=journal)
    app.include_router(monitoring_router())
    handler = JournalHandler(journal)
    logging.getLogger().addHandler(handler)
    own = logging.getLogger(OWN_LOGGERS)
    if own.level == logging.NOTSET:
        own.setLevel(logging.INFO)
    return journal
