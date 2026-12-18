"""
Общие ошибки интеграций и их перевод в HTTP-ответы
"""

from collections.abc import Awaitable, Callable, Iterator, Mapping
from contextlib import contextmanager
from functools import wraps
from http import HTTPStatus
from types import MappingProxyType
from typing import Final

import httpx
from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse


class IntegrationError(Exception):
    """
    Ошибка внешней интеграции с безопасным текстом для API

    Вид сбоя задаёт подкласс, а HTTP-статус выбирает обработчик приложения.
    """

    def __init__(self, message: str, code: str | None = None) -> None:
        """
        Сохраняет сообщение без секретов и необязательный код причины

        По коду интерфейс отличает причину, которую пользователь исправляет сам,
        например ненастроенную интеграцию, не разбирая текст сообщения.
        """
        super().__init__(message)
        self.code = code


class IntegrationUnavailable(IntegrationError):
    """
    Внешняя система не ответила или временно не принимает запросы
    """


class IntegrationTimeout(IntegrationError):
    """
    Внешняя система не ответила вовремя
    """


class IntegrationRejected(IntegrationError):
    """
    Внешняя система отказала в запросе или вернула непонятный ответ
    """


class IntegrationNotFound(IntegrationError):
    """
    Внешняя система не нашла запрошенную запись
    """


class IntegrationNotConfigured(IntegrationError):
    """
    Интеграция не настроена: пользователь исправляет это сам
    """


type IntegrationStatuses = Mapping[type[IntegrationError], HTTPStatus]

INTEGRATION_STATUSES: Final[IntegrationStatuses] = MappingProxyType(
    {
        IntegrationError: HTTPStatus.BAD_GATEWAY,
        IntegrationUnavailable: HTTPStatus.SERVICE_UNAVAILABLE,
        IntegrationTimeout: HTTPStatus.GATEWAY_TIMEOUT,
        IntegrationRejected: HTTPStatus.BAD_GATEWAY,
        IntegrationNotFound: HTTPStatus.NOT_FOUND,
        IntegrationNotConfigured: HTTPStatus.SERVICE_UNAVAILABLE,
    }
)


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
        raise IntegrationTimeout(timeout) from None
    except httpx.RequestError:
        raise IntegrationUnavailable(unavailable) from None


def integration_status(error: IntegrationError, statuses: IntegrationStatuses) -> HTTPStatus:
    """
    Статус ближайшего по иерархии вида ошибки из таблицы
    """
    return next(statuses[kind] for kind in type(error).__mro__ if kind in statuses)


def integration_error_handler(
    statuses: IntegrationStatuses = INTEGRATION_STATUSES,
) -> Callable[[Request, IntegrationError], Awaitable[JSONResponse]]:
    """
    Обработчик ошибок интеграции; статусы сервиса дополняют общую таблицу
    """
    table = {**INTEGRATION_STATUSES, **statuses}

    async def respond(request: Request, exc: IntegrationError) -> JSONResponse:
        """
        Возвращает статус вида ошибки, её текст и код причины
        """
        content = {"detail": str(exc)} | ({"code": exc.code} if exc.code else {})
        return JSONResponse(status_code=integration_status(exc, table), content=content)

    return respond


integration_error_response: Final = integration_error_handler()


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
