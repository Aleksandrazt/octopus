"""
HTTP-клиент для проверки состояния сервисов.
"""

import httpx

from services.common.constant.response import HealthResponse

from .constant import SERVICE_URLS, Service
from .decorator import translate_service_errors
from .helper import model_validate_json


async def get_health(service: Service) -> HealthResponse:
    """
    Получение статуса указанного сервиса.
    """

    @translate_service_errors(service.value)
    async def fetch() -> HealthResponse:
        async with httpx.AsyncClient(timeout=2.0) as client:
            response = await client.get(f"{SERVICE_URLS[service].rstrip('/')}/health")
            response.raise_for_status()
            return model_validate_json(
                HealthResponse, response, f"Invalid response from {service.value}"
            )

    return await fetch()
