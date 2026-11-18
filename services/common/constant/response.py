"""
Описание ответов API
"""

from typing import Literal

from pydantic import BaseModel


class HealthResponse(BaseModel):
    """
    Ответ на запрос проверки состояния сервиса
    """

    status: Literal["ok"]
    service: str
