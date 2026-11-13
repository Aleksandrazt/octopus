"""
Точка входа в придложение
"""

import asyncio

from fastapi import FastAPI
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
    return {
        "gateway": {"status": "ok"},
        **{
            service.value: {"status": result.status}
            for service, result in zip(Service, statuses, strict=True)
        },
    }
