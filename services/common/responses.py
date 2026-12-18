"""
Общие HTTP-ответы обработчиков: отсутствующий объект, успешная операция, ответ на исключение
"""

from collections.abc import Awaitable, Callable
from http import HTTPStatus

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from services.common.constant.enums import Status
from services.common.schemas.response import OperationStatus

__all__ = ["ExceptionHandler", "error_response", "not_found", "ok"]

type ExceptionHandler = Callable[[Request, Exception], Awaitable[JSONResponse]]


def not_found(detail: str) -> HTTPException:
    """
    Ответ об отсутствующем объекте с понятной причиной
    """
    return HTTPException(HTTPStatus.NOT_FOUND, detail)


def ok() -> OperationStatus:
    """
    Ответ об успешной операции
    """
    return OperationStatus(status=Status.OK)


def error_response(status: HTTPStatus, detail: str | None = None) -> ExceptionHandler:
    """
    Обработчик исключения, отвечающий статусом и причиной

    Без detail причиной становится текст исключения: так сервис передаёт в ответ
    понятное сообщение прикладной ошибки.
    """

    async def respond(request: Request, exc: Exception) -> JSONResponse:
        """
        Перевести исключение в JSON-ответ с полем detail
        """
        return JSONResponse(status_code=status, content={"detail": detail or str(exc)})

    return respond
