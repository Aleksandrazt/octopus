"""
Маршрут проверки состояния подключённых сервисов
"""

import asyncio

from fastapi import APIRouter

from services.common.constant.enums import Status
from services.common.schemas.response import OperationStatus
from services.gateway.dependencies import Dependencies
from services.gateway.service_name import GATEWAY
from services.gateway.utils.service_health import get_health

router = APIRouter()


@router.get("/check_all_services", response_model_exclude_none=True)
async def check_all_services(
    dependencies: Dependencies,
) -> dict[str, OperationStatus]:
    """
    Проверка состояния всех сервисов
    """
    statuses = await asyncio.gather(
        *(
            get_health(dependencies.client, service, dependencies.urls[service])
            for service in dependencies.urls
        )
    )
    return {
        GATEWAY: OperationStatus(status=Status.OK),
        **dict(zip(dependencies.urls, statuses, strict=True)),
    }
