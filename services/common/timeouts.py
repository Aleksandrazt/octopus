"""
Согласованные бюджеты выполнения команд и ожидания решения

Бюджеты запроса к Worker читает и Task Manager на Go: их переменные и значения по
умолчанию попадают в services/common_go/task/contract.go через generate.py.
"""

import os
from dataclasses import dataclass
from typing import Final

INTEGRATION_REQUEST_SECONDS: Final = 5
GATEWAY_RESPONSE_MARGIN_SECONDS: Final = 2
# Ожидание ответа раздела с прогрессом ачивок: раздел считает метрики запросами к своей базе
ACHIEVEMENT_SOURCE_SECONDS: Final = 10
# Ручной опрос ачивок: разделы опрашиваются параллельно, затем идут записи в дневник
ACHIEVEMENTS_SYNC_SECONDS: Final = 3 * ACHIEVEMENT_SOURCE_SECONDS + GATEWAY_RESPONSE_MARGIN_SECONDS


def seconds(name: str, default: int) -> int:
    """
    Читает положительный таймаут в секундах
    """
    value = int(os.environ.get(name, default))
    if value <= 0:
        raise ValueError(f"{name} должен быть больше нуля")
    return value


@dataclass(frozen=True, slots=True)
class Budget:
    """
    Бюджет в секундах: переменная окружения и значение по умолчанию
    """

    variable: str
    default: int

    def read(self) -> int:
        """
        Текущее значение бюджета из окружения
        """
        return seconds(self.variable, self.default)


DEVELOPMENT_LOOKUP: Final = Budget("DEVELOPMENT_LOOKUP_SECONDS", 3)
GIT_COMMAND: Final = Budget("GIT_COMMAND_SECONDS", 8)
WORKER_RESPONSE_MARGIN: Final = Budget("WORKER_RESPONSE_MARGIN_SECONDS", 4)
VERIFICATION_QUEUE: Final = Budget("VERIFICATION_QUEUE_SECONDS", 15)
DECISION_RESPONSE_MARGIN: Final = Budget("DECISION_RESPONSE_MARGIN_SECONDS", 2)
PLANNER_CALENDAR: Final = Budget("PLANNER_CALENDAR_SECONDS", 8)
PLANNER_SUGGESTIONS: Final = Budget("PLANNER_SUGGESTIONS_SECONDS", 5)
# Из этих частей Task Manager складывает бюджет одного запроса к Worker
WORKER_REQUEST_BUDGETS: Final = (WORKER_RESPONSE_MARGIN, DEVELOPMENT_LOOKUP, GIT_COMMAND)


def development_lookup_timeout() -> int:
    """
    Возвращает бюджет запроса метаданных проекта
    """
    return DEVELOPMENT_LOOKUP.read()


def git_command_timeout() -> int:
    """
    Возвращает общий бюджет Git-команд одной задачи
    """
    return GIT_COMMAND.read()


def worker_request_timeout() -> int:
    """
    Возвращает бюджет одного запроса к Worker: поиск проекта, Git и запас ответа
    """
    return sum(budget.read() for budget in WORKER_REQUEST_BUDGETS)


def verification_timeout() -> int:
    """
    Добавляет к бюджету Worker запас доставки и ожидания в очереди
    """
    return worker_request_timeout() + VERIFICATION_QUEUE.read()


def decision_timeout() -> int:
    """
    Добавляет к бюджету проверки запас на запись решения и ответ
    """
    return verification_timeout() + DECISION_RESPONSE_MARGIN.read()


def planner_calendar_timeout() -> int:
    """
    Возвращает бюджет чтения событий дня из календаря Apple
    """
    return PLANNER_CALENDAR.read()


def planner_suggestions_timeout() -> int:
    """
    Возвращает бюджет ответа одного раздела-источника подсказок плана дня
    """
    return PLANNER_SUGGESTIONS.read()
