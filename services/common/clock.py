"""
Сегодняшняя дата в часовом поясе пользователя, а не контейнера
"""

import os
from collections.abc import Callable
from datetime import date, datetime
from typing import Final
from zoneinfo import ZoneInfo

# Часовой пояс пользователя стенда, если переменная сервиса не задана
DEFAULT_TIME_ZONE: Final = "Europe/Moscow"


def time_zone_from_env(name: str) -> ZoneInfo:
    """
    Прочитать часовой пояс из переменной окружения; пустая — DEFAULT_TIME_ZONE

    Неизвестное имя пояса — ZoneInfoNotFoundError при старте сервиса.
    """
    return ZoneInfo(os.getenv(name) or DEFAULT_TIME_ZONE)


def today_in(zone: ZoneInfo) -> Callable[[], date]:
    """
    Источник сегодняшней даты в часовом поясе: контейнеры живут в UTC, и после
    полуночи по местному времени date.today() вернул бы вчерашний день
    """
    return lambda: datetime.now(zone).date()
