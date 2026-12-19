"""
Маршрут проверки состояния подключённых сервисов
"""

import asyncio
from typing import Final

from fastapi import APIRouter

from services.common.constant.enums import Status
from services.common.schemas.response import OperationStatus
from services.gateway.dependencies import Dependencies
from services.gateway.service_name import GATEWAY, Service
from services.gateway.utils.service_health import get_health

DISABLED: Final = OperationStatus(status=Status.DISABLED)

router = APIRouter()


@router.get("/check_all_services", response_model_exclude_none=True)
async def check_all_services(
    dependencies: Dependencies,
) -> dict[str, OperationStatus]:
    """
    Проверка состояния всех сервисов

    Сервис без адреса отключён на стенде: Gateway его не опрашивает и отмечает статусом
    disabled, а Web UI по этой отметке не показывает его разделы и вкладки.
    """
    connected = list(dependencies.urls)
    statuses = await asyncio.gather(
        *(
            get_health(dependencies.client, service, dependencies.urls[service])
            for service in connected
        )
    )
    return {
        GATEWAY: OperationStatus(status=Status.OK),
        **dict.fromkeys(Service, DISABLED),
        **dict(zip(connected, statuses, strict=True)),
    }
