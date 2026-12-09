"""
Перевод ошибок ограничений базы в HTTP-ответ
"""

from http import HTTPStatus
from typing import Final

from fastapi import Request
from fastapi.responses import JSONResponse

CONSTRAINT_CONFLICT: Final = "Изменение противоречит сохранённым данным записи"


async def integrity_error_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Возвращает конфликт, не раскрывая текст ошибки PostgreSQL
    """
    return JSONResponse(status_code=HTTPStatus.CONFLICT, content={"detail": CONSTRAINT_CONFLICT})
