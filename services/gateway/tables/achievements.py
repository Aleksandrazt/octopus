"""
Маршруты Gateway для Achievements: страница ачивок и опрос разделов
"""

from services.common.timeouts import ACHIEVEMENTS_SYNC_SECONDS
from services.gateway.passthrough import GET, POST, Route, service_router
from services.gateway.service_name import Service


def sync_budget() -> float:
    """
    Бюджет ответа ручного опроса разделов
    """
    return ACHIEVEMENTS_SYNC_SECONDS


router = service_router(
    Service.ACHIEVEMENTS,
    "Achievements",
    [
        Route("/achievements", GET),
        Route("/achievements/sync", POST, timeout=sync_budget),
    ],
)
