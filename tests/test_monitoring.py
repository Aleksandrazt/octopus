"""
Проверки наблюдения за сервисами: журнал, снимок нагрузки, прослойка и сводка Gateway
"""

import logging
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI, HTTPException

from services.common.monitoring import (
    LogKind,
    LogLevel,
    LogQuery,
    ServiceJournal,
    install_monitoring,
)
from services.common.monitoring.journal import JournalHandler, percentile, status_level
from services.common.monitoring.process import read_memory
from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app as gateway_app
from services.gateway.service_name import Service

NOW = datetime(2026, 12, 18, 12, 0, tzinfo=UTC)


def clock(moments: list[datetime]):
    """
    Часы, которые показывают последний момент списка
    """
    return lambda: moments[-1]


def test_journal_filters_by_kind_level_and_text():
    """
    Отбор по виду, важности не ниже заданной и подстроке; новые записи первыми
    """
    journal = ServiceJournal("notes", now=clock([NOW]))
    journal.request("GET", "/notes?folder=1", 200, 12.3)
    journal.request("POST", "/notes", 422, 5)
    journal.request("GET", "/notes/broken", 500, 40)
    journal.event(LogLevel.INFO, "Папка перенесена")

    texts = [entry.text for entry in journal.entries(LogQuery())]
    assert texts[0] == "Папка перенесена"
    assert texts[-1] == "GET /notes?folder=1 → 200 · 12 мс"
    errors = journal.entries(LogQuery(level=LogLevel.WARNING))
    assert [entry.status for entry in errors] == [500, 422]
    requests = journal.entries(LogQuery(kind=LogKind.REQUEST, query="BROKEN"))
    assert [entry.path for entry in requests] == ["/notes/broken"]
    assert len(journal.entries(LogQuery(limit=1))) == 1


def test_snapshot_counts_requests_and_timing_window():
    """
    Счётчики с запуска, запросы за минуту и время ответа за последние минуты
    """
    moments = [NOW]
    journal = ServiceJournal("tracker", now=clock(moments))
    journal.request("GET", "/old", 200, 1000)
    moments.append(NOW + timedelta(minutes=10))
    for duration in (10, 20, 30):
        journal.request("GET", "/fresh", 200, duration)
    journal.request("GET", "/fail", 500, 40)
    journal.event(LogLevel.WARNING, "Медленный ответ")

    snapshot = journal.snapshot()
    assert snapshot.service == "tracker"
    assert snapshot.uptime_seconds == 600
    assert (snapshot.requests_total, snapshot.errors_total, snapshot.warnings_total) == (5, 1, 1)
    assert snapshot.requests_last_minute == 4
    assert snapshot.average_ms == 25
    assert snapshot.p95_ms == 40
    assert snapshot.threads >= 1


def test_percentile_and_memory_reading(tmp_path):
    """
    Перцентиль по отсортированным значениям; память читается из /proc, без файла — None
    """
    assert percentile([], 0.95) is None
    assert percentile([5, 1, 3], 0.5) == 3
    status = tmp_path / "status"
    status.write_text("Name:\tpython\n\nVmHWM:\t  2048 kB\nVmRSS:\t  1024 kB\n", "ascii")
    memory = read_memory(status)
    assert (memory.current, memory.peak) == (1024 * 1024, 2048 * 1024)
    assert read_memory(tmp_path / "missing").current is None


def test_logging_handler_keeps_own_info_and_foreign_warnings():
    """
    Свои записи logging попадают с INFO, чужие — только с WARNING, исключение дописывается
    """
    journal = ServiceJournal("telegram", now=clock([NOW]))
    handler = JournalHandler(journal)

    def emit(name: str, level: int, message: str, exc_info=None) -> None:
        handler.emit(logging.LogRecord(name, level, __file__, 1, message, None, exc_info))

    emit("services.telegram.journal", logging.INFO, "Команда /start")
    emit("httpx", logging.INFO, "HTTP Request: GET")
    emit("httpx", logging.WARNING, "Повтор запроса")
    try:
        raise ValueError("нет токена")
    except ValueError as error:
        emit("services.telegram", logging.ERROR, "Сбой опроса", (ValueError, error, None))

    entries = journal.entries(LogQuery())
    assert [(entry.level, entry.text) for entry in entries] == [
        (LogLevel.ERROR, "Сбой опроса: ValueError: нет токена"),
        (LogLevel.WARNING, "Повтор запроса"),
        (LogLevel.INFO, "Команда /start"),
    ]


def monitored_app() -> FastAPI:
    """
    Небольшое приложение с журналом: обычный ответ, ошибка HTTP и падение
    """
    app = FastAPI()
    install_monitoring(app, "sample")

    @app.get("/items")
    async def items() -> list[int]:
        return [1]

    @app.get("/missing")
    async def missing() -> None:
        raise HTTPException(404, "нет")

    @app.get("/crash")
    async def crash() -> None:
        raise RuntimeError("упало")

    @app.get("/health")
    async def health() -> dict:
        return {}

    return app


@pytest.mark.anyio
async def test_middleware_records_requests_and_serves_log():
    """
    Прослойка пишет запросы с кодом ответа, падение — ошибкой; служебные пути не пишутся
    """
    app = monitored_app()
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://sample.test") as client:
        await client.get("/items", params={"page": 2})
        await client.get("/missing")
        await client.get("/crash")
        await client.get("/health")
        log = (await client.get("/monitoring/log", params={"kind": "request"})).json()
        errors = (await client.get("/monitoring/log", params={"level": "error"})).json()
        snapshot = (await client.get("/monitoring")).json()

    assert [(entry["path"], entry["status"]) for entry in log] == [
        ("/crash", 500),
        ("/missing", 404),
        ("/items?page=2", 200),
    ]
    assert {entry["kind"] for entry in errors} == {"request", "event"}
    assert any("RuntimeError: упало" in entry["text"] for entry in errors)
    assert snapshot["service"] == "sample" and snapshot["requests_total"] == 3


@pytest.fixture
async def gateway_client(monkeypatch):
    """
    Gateway с адресами двух сервисов
    """
    for service in Service:
        monkeypatch.delenv(f"{service.name}_URL", raising=False)
    monkeypatch.setenv("NOTES_URL", "http://notes.test")
    monkeypatch.setenv("TRACKER_URL", "http://tracker.test")
    async with (
        gateway_app.router.lifespan_context(gateway_app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=gateway_app), base_url="http://gateway"
        ) as client,
    ):
        yield client


@pytest.mark.anyio
async def test_gateway_collects_snapshots_and_forwards_log(gateway_client):
    """
    Сводка: Gateway, живой сервис и недоступный; журнал сервиса передаётся с отбором
    """
    snapshot = ServiceJournal("notes", now=clock([NOW])).snapshot().model_dump(mode="json")
    seen: list[httpx.URL] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request.url)
        if request.url.host == "tracker.test":
            raise httpx.ConnectError("нет связи", request=request)
        if request.url.path == "/monitoring":
            return httpx.Response(200, json=snapshot)
        return httpx.Response(200, json=[])

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        urls = gateway_app.state.dependencies.urls
        gateway_app.state.dependencies = GatewayDependencies(upstream, urls)
        states = (await gateway_client.get("/monitoring/services")).json()
        log = await gateway_client.get(
            "/monitoring/services/notes/log", params={"level": "error", "query": "папка"}
        )
        own = await gateway_client.get("/monitoring/services/gateway/log")
        unknown = await gateway_client.get("/monitoring/services/nowhere/log")

    by_service = {state["service"]: state for state in states}
    assert by_service["gateway"]["snapshot"]["service"] == "gateway"
    assert by_service["notes"]["snapshot"]["service"] == "notes"
    assert by_service["tracker"] == {
        "service": "tracker",
        "snapshot": None,
        "error": "Сервис недоступен",
    }
    assert log.status_code == 200
    forwarded = next(url for url in seen if url.path == "/monitoring/log")
    assert dict(forwarded.params) == {"level": "error", "query": "папка"}
    assert own.status_code == 200 and isinstance(own.json(), list)
    assert unknown.status_code == 404


@pytest.mark.parametrize(
    ("status", "level"),
    [(200, LogLevel.INFO), (404, LogLevel.WARNING), (503, LogLevel.WARNING), (500, LogLevel.ERROR)],
)
def test_service_unavailable_is_warning(status, level):
    """
    503 — временная недоступность (база перезапускается), а не сбой сервиса
    """
    assert status_level(status) == level
