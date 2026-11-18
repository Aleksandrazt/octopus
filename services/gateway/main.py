"""
Точка входа в придложение
"""

import asyncio

from fastapi import FastAPI, HTTPException

from services.common.constant.response import HealthResponse
from services.gateway.utilit.constant import Service
from services.gateway.utilit.service_health import get_health

app = FastAPI()


@app.get("/health")
async def health() -> HealthResponse:
    """
    Проверка что сервис работает
    """
    return HealthResponse(status="ok", service="gateway")


@app.get("/check_all_services")
async def check_all_services() -> dict[str, dict[str, str]]:
    """
    Проверка состояния всех сервисов
    """
    statuses = await asyncio.gather(*(get_health(service) for service in Service))
    response = {
        "gateway": {"status": "ok"},
    }
    for service, result in zip(Service, statuses, strict=True):
        if service.value == result.service:
            response[service.value] = {"status": result.status}
        else:
            raise HTTPException(502, f"Invalid response from {service.value}")
    return response
