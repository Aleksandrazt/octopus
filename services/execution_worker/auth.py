"""
Проверка токена Task Manager на маршруте исполнения задач
"""

import hmac
from collections.abc import Callable
from http import HTTPStatus
from typing import Annotated, Final

from fastapi import Header, HTTPException

BEARER: Final = "Bearer"
TOKEN_VARIABLE: Final = "WORKER_TOKEN"
# Файл кладёт secrets-init; путь переопределяется через WORKER_TOKEN_FILE
DEFAULT_TOKEN_FILE: Final = "/run/octopus/secrets/worker_token"
BEARER_PREFIX: Final = f"{BEARER} "
TOKEN_NOT_CONFIGURED: Final = "Токен Worker не настроен: задай WORKER_TOKEN или WORKER_TOKEN_FILE"
TOKEN_REQUIRED: Final = "Нужен токен Worker"

type TokenSource = Callable[[], str]
type TokenCheck = Callable[[str], None]


def bearer_token(authorization: str) -> str:
    """
    Токен из заголовка Authorization вида «Bearer <токен>» или пустая строка
    """
    return (
        authorization.removeprefix(BEARER_PREFIX) if authorization.startswith(BEARER_PREFIX) else ""
    )


def require_token(expected: TokenSource) -> TokenCheck:
    """
    Создаёт зависимость FastAPI, которая пропускает запрос только с верным токеном

    Без настроенного токена маршрут закрыт: Worker не исполняет команды от любого
    соседа по сети.
    """

    def verify(authorization: Annotated[str, Header()] = "") -> None:
        """
        Сравнивает токен запроса с настроенным за постоянное время
        """
        token = expected()
        if not token:
            raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, TOKEN_NOT_CONFIGURED)
        if not hmac.compare_digest(bearer_token(authorization).encode(), token.encode()):
            raise HTTPException(
                HTTPStatus.UNAUTHORIZED, TOKEN_REQUIRED, {"WWW-Authenticate": BEARER}
            )

    return verify
