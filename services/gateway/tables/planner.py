"""
Маршруты Gateway для Planner: план дня, регулярные дела и шаблоны
"""

from services.common.timeouts import (
    GATEWAY_RESPONSE_MARGIN_SECONDS,
    planner_calendar_timeout,
    planner_suggestions_timeout,
)
from services.gateway.passthrough import CREATED, DELETE, GET, PATCH, POST, Route, service_router
from services.gateway.service_name import Service


def planner_day_budget() -> float:
    """
    Бюджет ответа дня: календарь Apple ограничен своим бюджетом, дела из базы быстрые
    """
    return planner_calendar_timeout() + GATEWAY_RESPONSE_MARGIN_SECONDS


def planner_suggestions_budget() -> float:
    """
    Бюджет ответа подсказок: разделы опрашиваются параллельно, каждый в своём бюджете
    """
    return planner_suggestions_timeout() + GATEWAY_RESPONSE_MARGIN_SECONDS


router = service_router(
    Service.PLANNER,
    "Planner",
    [
        Route("/planner/days/{day}", GET, timeout=planner_day_budget),
        Route("/planner/days/{day}/calendar-sync", POST, timeout=planner_day_budget),
        Route("/planner/suggestions", GET, timeout=planner_suggestions_budget),
        Route("/planner/items", POST, CREATED),
        Route("/planner/items/{item_id}", PATCH),
        Route("/planner/items/{item_id}", DELETE),
        Route("/planner/routines", GET),
        Route("/planner/routines", POST, CREATED),
        Route("/planner/routines/{routine_id}", GET),
        Route("/planner/routines/{routine_id}", PATCH),
        Route("/planner/routines/{routine_id}", DELETE),
        Route("/planner/templates", GET),
        Route("/planner/templates", POST, CREATED),
        Route("/planner/templates/{template_id}", DELETE),
    ],
)
