"""
Потеря соединения с базой: каждый сервис с Postgres отвечает 503, а не ошибкой 500
"""

import importlib
import logging
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy.exc import OperationalError

from services.common.db.errors import (
    DATABASE_UNAVAILABLE,
    database_unavailable_response,
    handle_unavailable_database,
)
from services.common.monitoring import install_monitoring
from services.common.monitoring.schema import LogLevel, LogQuery

SERVICES_ROOT = Path(__file__).resolve().parents[1] / "services"
DB_ERROR = OperationalError("SELECT 1", {}, Exception("failed to resolve host 'postgres'"))


def database_services() -> list[str]:
    """
    Сервисы, у которых есть подключение к Postgres: их main собирает движок базы
    """
    return sorted(
        main.parent.name
        for main in SERVICES_ROOT.glob("*/main.py")
        if "DatabaseEngine" in main.read_text(encoding="utf-8")
    )


def test_every_database_service_is_covered():
    """
    Список не пуст и включает сервисы, где сбой базы уже встречался на стенде
    """
    assert {"credentials", "publications", "workflow"} <= set(database_services())


@pytest.mark.parametrize("service", database_services())
def test_service_answers_503_when_database_is_down(service):
    """
    Каждый сервис с базой переводит потерю соединения в ответ 503
    """
    app = importlib.import_module(f"services.{service}.main").app
    assert app.exception_handlers.get(OperationalError) is database_unavailable_response


@pytest.mark.anyio
async def test_unavailable_database_is_warning_in_journal(caplog):
    """
    Ответ 503 и запись в журнале — предупреждения, без трассировки
    """
    app = FastAPI()
    handle_unavailable_database(app)
    journal = install_monitoring(app, "probe")

    @app.get("/items")
    async def items() -> None:
        raise DB_ERROR

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        with caplog.at_level(logging.WARNING):
            answer = await client.get("/items")
    assert (answer.status_code, answer.json()) == (503, {"detail": DATABASE_UNAVAILABLE})
    assert journal.entries(LogQuery(level=LogLevel.ERROR)) == []
    assert [record.levelno for record in caplog.records if record.levelno >= logging.ERROR] == []
