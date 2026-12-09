"""
HTTP-клиент для проверки состояния сервисов
"""

import httpx
from pydantic import ValidationError

from services.common.constant.enums import Status
from services.common.schemas.response import HealthResponse, OperationStatus
from services.gateway.service_name import Service


def _failure(message: str) -> OperationStatus:
    """
    Формирует статус ошибки с причиной для ответа Gateway
    """
    return OperationStatus(status=Status.ERROR, error=message)


def _invalid_response(service: Service) -> OperationStatus:
    """
    Сообщает, что сервис вернул ответ не по контракту проверки состояния
    """
    return _failure(f"Некорректный ответ от {service}")


async def get_health(client: httpx.AsyncClient, service: Service, url: str) -> OperationStatus:
    """
    Получение статуса указанного сервиса
    """

    try:
        response = await client.get(f"{url.rstrip('/')}/health")
        response.raise_for_status()
        result = HealthResponse.model_validate_json(response.content)
    except httpx.RequestError:
        return _failure(f"{service} недоступен")
    except httpx.HTTPStatusError:
        return _failure(f"{service} вернул ошибку")
    except ValidationError:
        return _invalid_response(service)
    if result.service != service:
        return _invalid_response(service)
    return OperationStatus(status=result.status)
