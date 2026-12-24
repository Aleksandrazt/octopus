"""
Маршруты Gateway для Telegram: состояние бота и отправка в чат
"""

from typing import Final

from services.gateway.passthrough import GET, POST, PUT, Route, service_router
from services.gateway.service_name import Service
from services.gateway.tables.planner import planner_day_budget

# Отправка в Telegram: сообщение, а для карточки трекера ещё и загрузка кадров
TELEGRAM_SEND_SECONDS: Final = 30.0
TELEGRAM_SHARE_ITEM_SECONDS: Final = 90.0


def telegram_day_budget() -> float:
    """
    Бюджет отправки дня: сначала собрать день с календарём, затем отправить в Telegram
    """
    return planner_day_budget() + TELEGRAM_SEND_SECONDS


router = service_router(
    Service.TELEGRAM,
    "Telegram",
    [
        Route("/telegram/status", GET),
        Route("/telegram/polling", PUT),
        Route("/telegram/journal", GET),
        Route("/telegram/messages", POST, timeout=lambda: TELEGRAM_SEND_SECONDS),
        Route("/telegram/share/day", POST, timeout=telegram_day_budget),
        Route(
            "/telegram/share/tracker-items/{item_id}",
            POST,
            timeout=lambda: TELEGRAM_SHARE_ITEM_SECONDS,
        ),
    ],
)
