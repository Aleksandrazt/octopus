"""
Перевод ошибок базы в HTTP-ответ
"""

import logging
from http import HTTPStatus
from typing import Final

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError

CONSTRAINT_CONFLICT: Final = "Изменение противоречит сохранённым данным записи"
DATABASE_UNAVAILABLE: Final = "База данных временно недоступна"

logger = logging.getLogger(__name__)


async def integrity_error_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Возвращает конфликт, не раскрывая текст ошибки PostgreSQL
    """
    return JSONResponse(status_code=HTTPStatus.CONFLICT, content={"detail": CONSTRAINT_CONFLICT})


async def database_unavailable_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Возвращает 503, пока база недоступна, и пишет предупреждение без трассировки

    Postgres перезапускается вместе со стендом: соединение пропадает на полминуты и
    восстанавливается само, поэтому это временная недоступность, а не ошибка сервиса.
    """
    logger.warning("База данных недоступна для %s: %s", request.url.path, exc)
    return JSONResponse(
        status_code=HTTPStatus.SERVICE_UNAVAILABLE, content={"detail": DATABASE_UNAVAILABLE}
    )


def handle_unavailable_database(app: FastAPI) -> None:
    """
    Подключить к сервису ответ 503 на потерю соединения с базой вместо ошибки 500
    """
    app.add_exception_handler(OperationalError, database_unavailable_response)
