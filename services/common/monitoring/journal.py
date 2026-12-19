"""
Журнал сервиса в памяти: последние запросы и события, счётчики и время ответа
"""

import logging
import threading
from collections import deque
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from http import HTTPStatus
from typing import Final, override

from services.common.monitoring.process import CpuMeter, read_memory
from services.common.monitoring.schema import (
    LogEntry,
    LogKind,
    LogLevel,
    LogQuery,
    ServiceSnapshot,
)

# Журнал живёт в памяти процесса: после перезапуска начинается заново
JOURNAL_SIZE: Final = 1000
# Время ответа считается по запросам этого окна
TIMING_WINDOW: Final = timedelta(minutes=5)
MINUTE: Final = timedelta(minutes=1)
P95: Final = 0.95
# Ответы с этими кодами и выше считаются предупреждениями и ошибками
WARNING_STATUS: Final = 400
ERROR_STATUS: Final = 500
LEVEL_RANK: Final = {LogLevel.INFO: 0, LogLevel.WARNING: 1, LogLevel.ERROR: 2}
LOGGING_LEVELS: Final = {
    logging.ERROR: LogLevel.ERROR,
    logging.WARNING: LogLevel.WARNING,
    logging.INFO: LogLevel.INFO,
}
# События кода проекта пишутся с INFO, сторонних библиотек — с WARNING
OWN_LOGGERS: Final = "services"


def status_level(status: int) -> LogLevel:
    """
    Важность запроса по коду ответа; 503 — временная недоступность, а не сбой сервиса
    """
    if status >= ERROR_STATUS and status != HTTPStatus.SERVICE_UNAVAILABLE:
        return LogLevel.ERROR
    return LogLevel.WARNING if status >= WARNING_STATUS else LogLevel.INFO


def percentile(values: list[float], share: float) -> float | None:
    """
    Значение, ниже которого лежит доля share отсортированных значений
    """
    if not values:
        return None
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * share))]


class ServiceJournal:
    """
    Последние записи журнала, новые в конце; счётчики считаются с запуска процесса
    """

    def __init__(
        self,
        service: str,
        size: int = JOURNAL_SIZE,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """
        Пустой журнал сервиса заданного размера
        """
        self.service = service
        self._entries: deque[LogEntry] = deque(maxlen=size)
        self._now = now
        self._started_at = now()
        self._cpu = CpuMeter()
        self._lock = threading.Lock()
        self._requests = self._errors = self._warnings = 0

    def request(self, method: str, path: str, status: int, duration_ms: float) -> None:
        """
        Записать обработанный запрос
        """
        level = status_level(status)
        text = f"{method} {path} → {status} · {duration_ms:.0f} мс"
        entry = LogEntry(
            at=self._now(),
            level=level,
            kind=LogKind.REQUEST,
            text=text,
            method=method,
            path=path,
            status=status,
            duration_ms=round(duration_ms, 1),
        )
        with self._lock:
            self._requests += 1
            self._count(level)
            self._entries.append(entry)

    def event(self, level: LogLevel, text: str) -> None:
        """
        Записать событие кода сервиса
        """
        entry = LogEntry(at=self._now(), level=level, kind=LogKind.EVENT, text=text)
        with self._lock:
            self._count(level)
            self._entries.append(entry)

    def _count(self, level: LogLevel) -> None:
        """
        Учесть ошибку или предупреждение в счётчиках
        """
        if level == LogLevel.ERROR:
            self._errors += 1
        elif level == LogLevel.WARNING:
            self._warnings += 1

    def entries(self, query: LogQuery) -> list[LogEntry]:
        """
        Записи под отбор, сначала новые
        """
        needle = query.query.casefold()
        rank = LEVEL_RANK[query.level] if query.level else 0
        with self._lock:
            entries = list(reversed(self._entries))
        chosen = (
            entry
            for entry in entries
            if (query.kind is None or entry.kind == query.kind)
            and LEVEL_RANK[entry.level] >= rank
            and needle in entry.text.casefold()
        )
        return [entry for _, entry in zip(range(query.limit), chosen, strict=False)]

    def snapshot(self) -> ServiceSnapshot:
        """
        Нагрузка, память и время ответа на этот момент
        """
        now = self._now()
        with self._lock:
            recent = [
                entry
                for entry in self._entries
                if entry.kind == LogKind.REQUEST and now - entry.at <= TIMING_WINDOW
            ]
            totals = (self._requests, self._errors, self._warnings)
        durations = [entry.duration_ms or 0.0 for entry in recent]
        memory = read_memory()
        return ServiceSnapshot(
            service=self.service,
            started_at=self._started_at,
            uptime_seconds=(now - self._started_at).total_seconds(),
            memory_bytes=memory.current,
            peak_memory_bytes=memory.peak,
            cpu_percent=self._cpu.sample(),
            threads=threading.active_count(),
            requests_total=totals[0],
            errors_total=totals[1],
            warnings_total=totals[2],
            requests_last_minute=sum(now - entry.at <= MINUTE for entry in recent),
            average_ms=round(sum(durations) / len(durations), 1) if durations else None,
            p95_ms=percentile(durations, P95),
        )


class JournalHandler(logging.Handler):
    """
    Переносит записи logging в журнал: свои с INFO, чужие с WARNING
    """

    def __init__(self, journal: ServiceJournal) -> None:
        """
        Привязать обработчик к журналу
        """
        super().__init__(logging.INFO)
        self._journal = journal

    @override
    def emit(self, record: logging.LogRecord) -> None:
        """
        Записать сообщение и, если есть, первую строку исключения
        """
        own = record.name == OWN_LOGGERS or record.name.startswith(f"{OWN_LOGGERS}.")
        if not own and record.levelno < logging.WARNING:
            return
        level = next(
            (value for threshold, value in LOGGING_LEVELS.items() if record.levelno >= threshold),
            LogLevel.INFO,
        )
        text = record.getMessage()
        if record.exc_info and record.exc_info[1] is not None:
            error = record.exc_info[1]
            text = f"{text}: {type(error).__name__}: {error}"
        self._journal.event(level, text)
