"""
Описание ответов API
"""

from typing import Literal

from pydantic import BaseModel

from services.common.constant.enums import Status


class HealthResponse(BaseModel):
    """
    Ответ на запрос проверки состояния сервиса
    """

    status: Literal[Status.OK]
    service: str


class OperationStatus(BaseModel):
    """
    Статус выполнения
    """

    status: Status
    error: int | str | None = None
