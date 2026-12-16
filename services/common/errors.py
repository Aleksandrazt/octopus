"""
Общие ошибки интеграций и их перевод в HTTP-ответы
"""

from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from functools import wraps
from http import HTTPStatus

import httpx
from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse


class IntegrationError(Exception):
    """
    Ошибка внешней интеграции с HTTP-статусом и безопасным текстом для API
    """

    def __init__(self, status: int, message: str, code: str | None = None) -> None:
        """
        Сохраняет статус, сообщение без секретов и необязательный код причины

        По коду интерфейс отличает причину, которую пользователь исправляет сам,
        например ненастроенную интеграцию, не разбирая текст сообщения.
        """
        super().__init__(message)
        self.status = status
        self.code = code


@contextmanager
def transport_errors(*, unavailable: str, timeout: str) -> Iterator[None]:
    """
    Переводит ошибки транспорта httpx в ошибку интеграции

    Причина не сохраняется: текст исключений httpx содержит адрес вызова,
    а в нём могут быть секреты, например токен вебхука.
    """
    try:
        yield
    except httpx.TimeoutException:
        raise IntegrationError(HTTPStatus.GATEWAY_TIMEOUT, timeout) from None
    except httpx.RequestError:
        raise IntegrationError(HTTPStatus.SERVICE_UNAVAILABLE, unavailable) from None


async def integration_error_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Возвращает статус и текст ошибки интеграции
    """
    if not isinstance(exc, IntegrationError):
        return JSONResponse(status_code=HTTPStatus.BAD_GATEWAY, content={"detail": str(exc)})
    content = {"detail": str(exc)} | ({"code": exc.code} if exc.code else {})
    return JSONResponse(status_code=exc.status, content=content)


async def bad_request_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Возвращает причину отклонения некорректного запроса
    """
    return JSONResponse(status_code=HTTPStatus.BAD_REQUEST, content={"detail": str(exc)})


def http_error[**P, R](
    errors: tuple[type[Exception], ...], status: int, detail: str | None
) -> Callable[[Callable[P, Awaitable[R]]], Callable[P, Awaitable[R]]]:
    """
    Преобразует ошибки зависимости в HTTP-ответ сервиса
    """

    def decorate(operation: Callable[P, Awaitable[R]]) -> Callable[P, Awaitable[R]]:
        """
        Сохраняет сигнатуру обработчика FastAPI
        """

        @wraps(operation)
        async def wrapped(*args: P.args, **kwargs: P.kwargs) -> R:
            """
            Выполняет операцию с переводом ожидаемых исключений
            """
            try:
                return await operation(*args, **kwargs)
            except errors as exc:
                raise HTTPException(status, detail or str(exc)) from exc

        return wrapped

    return decorate
