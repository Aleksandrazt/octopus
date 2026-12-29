"""
Маршруты Gateway для Development: проекты, задачи Битрикс24, отметки очерёдности и дни
"""

from typing import Final

from services.common.timeouts import GATEWAY_RESPONSE_MARGIN_SECONDS, INTEGRATION_REQUEST_SECONDS
from services.gateway.passthrough import (
    DELETE,
    GET,
    PUT,
    Route,
    crud_routes,
    service_router,
)
from services.gateway.service_name import Service

BITRIX_RESPONSE_TIMEOUT: Final = INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
BITRIX_BOARD_PAGES: Final = 10
# Доска собирает до BITRIX_BOARD_PAGES страниц Битрикс24 подряд
BITRIX_BOARD_RESPONSE_TIMEOUT: Final = (
    BITRIX_BOARD_PAGES * INTEGRATION_REQUEST_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS
)


def bitrix_budget() -> float:
    """
    Бюджет ответа одного запроса к Битрикс24
    """
    return BITRIX_RESPONSE_TIMEOUT


def bitrix_file_budget() -> float:
    """
    Бюджет начала ответа с файлом: запрос ссылки, затем само скачивание
    """
    return INTEGRATION_REQUEST_SECONDS + BITRIX_RESPONSE_TIMEOUT


def bitrix_board_budget() -> float:
    """
    Бюджет ответа доски задач
    """
    return BITRIX_BOARD_RESPONSE_TIMEOUT


router = service_router(
    Service.DEVELOPMENT,
    "Development",
    [
        Route("/bitrix/tasks", GET, timeout=bitrix_budget),
        # Доска идёт раньше /bitrix/tasks/{task_id}, иначе её перехватит чтение задачи
        Route("/bitrix/tasks/board", GET, timeout=bitrix_board_budget),
        Route("/bitrix/tasks/{task_id}", GET, timeout=bitrix_budget),
        Route("/bitrix/tasks/{task_id}/comments", GET, timeout=bitrix_budget),
        Route("/bitrix/files/{file_id}/content", GET, timeout=bitrix_file_budget, stream=True),
        Route("/bitrix/groups", GET, timeout=bitrix_budget),
        # Колонки, затем до четырёх страниц каждой: укладывается в бюджет доски
        Route("/bitrix/plan", GET, timeout=bitrix_board_budget),
        *crud_routes("/projects"),
        Route("/projects/{project_id}/bitrix-groups", PUT),
        Route("/task-marks", GET),
        Route("/task-marks/{task_id}", PUT),
        Route("/task-marks/{task_id}", DELETE),
        Route("/task-days", GET),
        Route("/task-days/{task_id}", PUT),
        Route("/task-days/{task_id}", DELETE),
    ],
)
