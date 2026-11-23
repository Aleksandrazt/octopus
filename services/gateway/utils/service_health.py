"""
HTTP-клиент для проверки состояния сервисов
"""

import httpx
from pydantic import ValidationError

from services.common.constant.enums import Status
from services.common.schemas.response import HealthResponse, OperationStatus

from .constant import Service
from .helper import parse_json_response


async def get_health(client: httpx.AsyncClient, service: Service, url: str) -> OperationStatus:
    """
    Получение статуса указанного сервиса
    """

    try:
        response = await client.get(f"{url.rstrip('/')}/health")
        response.raise_for_status()
        result = parse_json_response(HealthResponse, response)
    except httpx.RequestError:
        return OperationStatus(status=Status.ERROR, error=f"{service} is unavailable")
    except httpx.HTTPStatusError:
        return OperationStatus(status=Status.ERROR, error=f"{service} returned an error")
    except ValidationError:
        return OperationStatus(status=Status.ERROR, error=f"Invalid response from {service}")
    if result.service != service:
        return OperationStatus(status=Status.ERROR, error=f"Invalid response from {service}")
    return OperationStatus(status=result.status)
