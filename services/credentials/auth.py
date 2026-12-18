"""
Проверка токена сервиса-потребителя и защита ответов с открытыми значениями от кеша

Пользовательские маршруты принимают только Gateway: соседний контейнер без его токена
не выгрузит записи и не раскроет значения.
"""

from http import HTTPStatus
from typing import Annotated, Final

from fastapi import Depends, Header, HTTPException, Response

from services.common.dependencies import state_dependency
from services.credentials.access_policy import ServiceAccess

__all__ = [
    "BEARER_PREFIX",
    "NO_STORE",
    "GatewayCaller",
    "bearer_token",
    "calling_service",
    "gateway_caller",
    "no_store",
]

BEARER_PREFIX: Final = "Bearer "
NO_STORE: Final = {"Cache-Control": "no-store"}
TOKEN_REQUIRED: Final = "Нужен токен сервиса"
GATEWAY_ONLY: Final = "Маршрут доступен только через Gateway"

get_service_access = state_dependency("service_access", ServiceAccess)


def bearer_token(authorization: str) -> str:
    """
    Токен из заголовка Authorization вида «Bearer <токен>» или пустая строка
    """
    return (
        authorization.removeprefix(BEARER_PREFIX) if authorization.startswith(BEARER_PREFIX) else ""
    )


async def calling_service(
    access: Annotated[ServiceAccess, Depends(get_service_access)],
    authorization: Annotated[str, Header()] = "",
) -> str:
    """
    Определить сервис-потребитель по токену или ответить 401
    """
    token = bearer_token(authorization)
    caller = access.identify(token) if token else None
    if caller is None:
        raise HTTPException(HTTPStatus.UNAUTHORIZED, TOKEN_REQUIRED, {"WWW-Authenticate": "Bearer"})
    return caller


async def gateway_caller(
    access: Annotated[ServiceAccess, Depends(get_service_access)],
    caller: Annotated[str, Depends(calling_service)],
) -> str:
    """
    Пропустить только запрос Gateway: без токена 401, с токеном другого сервиса 403
    """
    if not access.is_gateway(caller):
        raise HTTPException(HTTPStatus.FORBIDDEN, GATEWAY_ONLY)
    return caller


GatewayCaller = Annotated[str, Depends(gateway_caller)]


def no_store(response: Response) -> None:
    """
    Запретить кешировать ответ с расшифрованным значением
    """
    response.headers.update(NO_STORE)
