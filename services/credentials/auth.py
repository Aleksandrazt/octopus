"""
Проверка токена сервиса-потребителя и защита ответов с открытыми значениями от кеша
"""

from http import HTTPStatus
from typing import Annotated, Final

from fastapi import Depends, Header, HTTPException, Response

from services.common.dependencies import state_dependency
from services.credentials.access_policy import ServiceAccess

__all__ = ["BEARER_PREFIX", "NO_STORE", "bearer_token", "calling_service", "no_store"]

BEARER_PREFIX: Final = "Bearer "
NO_STORE: Final = {"Cache-Control": "no-store"}
TOKEN_REQUIRED: Final = "Нужен токен сервиса"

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


def no_store(response: Response) -> None:
    """
    Запретить кешировать ответ с расшифрованным значением
    """
    response.headers.update(NO_STORE)
