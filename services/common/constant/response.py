"""
Описание ответов API
"""

from pydantic import BaseModel
from typing import Literal


class HealthResponse(BaseModel):
    """
    Ответ на запрос проверки состояния сервиса
    """

    status: Literal["ok"]
    service: str
