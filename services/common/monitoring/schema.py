"""
Контракты наблюдения за сервисом: снимок нагрузки и записи журнала
"""

from datetime import datetime
from enum import StrEnum
from typing import Annotated, Final

from pydantic import BaseModel, Field, StringConstraints

LOG_LIMIT: Final = 500


class LogLevel(StrEnum):
    """
    Важность записи журнала
    """

    INFO = "info"
    WARNING = "warning"
    ERROR = "error"


class LogKind(StrEnum):
    """
    Откуда запись: HTTP-запрос к сервису или событие из его кода
    """

    REQUEST = "request"
    EVENT = "event"


class LogEntry(BaseModel):
    """
    Запись журнала; у запроса есть метод, путь, ответ и длительность
    """

    at: datetime
    level: LogLevel
    kind: LogKind
    text: str
    method: str | None = None
    path: str | None = None
    status: int | None = None
    duration_ms: float | None = None


class LogQuery(BaseModel):
    """
    Отбор журнала: вид, важность не ниже level, подстрока и число записей
    """

    kind: LogKind | None = None
    level: LogLevel | None = None
    query: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    limit: int = Field(default=100, ge=1, le=LOG_LIMIT)


class ServiceSnapshot(BaseModel):
    """
    Нагрузка сервиса с запуска процесса

    Память — в байтах (None, если система её не сообщает), процессор — доля одного ядра
    в процентах с прошлого снимка. Время ответа считается по запросам последних минут.
    """

    service: str
    started_at: datetime
    uptime_seconds: float
    memory_bytes: int | None
    peak_memory_bytes: int | None
    cpu_percent: float | None
    threads: int
    requests_total: int
    errors_total: int
    warnings_total: int
    requests_last_minute: int
    average_ms: float | None
    p95_ms: float | None
