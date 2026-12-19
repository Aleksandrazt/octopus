"""
Проверки периодических фоновых операций: временный сбой не считается ошибкой
"""

import asyncio
import logging
from contextlib import suppress
from dataclasses import dataclass

import pytest

from services.common.scheduling import (
    MAX_CONSECUTIVE_FAILURES,
    TRANSIENT_OUTAGE_SECONDS,
    LoopHealth,
    periodically,
    report_failure,
)

pytestmark = pytest.mark.anyio

OPERATION_LOGGER = __name__


async def run_until(operation, monitor: LoopHealth, done: asyncio.Event) -> None:
    """
    Крутить операцию, пока она не отметит, что проверка закончена
    """
    loop = asyncio.create_task(periodically(operation, monitor, interval=0.001))
    try:
        await asyncio.wait_for(done.wait(), 1)
    finally:
        loop.cancel()
        with suppress(asyncio.CancelledError):
            await loop


def levels(caplog: pytest.LogCaptureFixture) -> list[int]:
    """
    Уровни записей журнала операции по порядку
    """
    return [record.levelno for record in caplog.records if record.name == OPERATION_LOGGER]


async def test_transient_failure_is_warning(caplog):
    """
    Сбой при перезапуске базы проходит сам и не попадает в журнал ошибкой
    """
    monitor = LoopHealth()
    done = asyncio.Event()
    calls = 0

    async def publish():
        """
        Один сбой соединения, затем успех
        """
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ConnectionError("failed to resolve host 'postgres'")
        done.set()

    with caplog.at_level(logging.WARNING, logger=OPERATION_LOGGER):
        await run_until(publish, monitor, done)

    assert levels(caplog) == [logging.WARNING]
    assert "postgres" in caplog.records[0].getMessage()
    assert caplog.records[0].exc_info is None
    assert monitor.failures == 0


@dataclass
class FakeClock:
    """
    Часы, которые двигает тест
    """

    now: float = 0.0

    def __call__(self) -> float:
        return self.now


async def publish():
    """
    Операция, имя которой попадает в журнал
    """


def fail_for(monitor: LoopHealth, clock: FakeClock, seconds: int) -> None:
    """
    Операция падает раз в секунду указанное время подряд
    """
    for _ in range(seconds):
        monitor.fail()
        report_failure(publish, monitor, ConnectionError("failed to resolve host 'postgres'"))
        clock.now += 1


def test_short_outage_of_many_attempts_stays_warning(caplog):
    """
    Postgres перезапускается полминуты: десятки попыток подряд — всё ещё предупреждения
    """
    clock = FakeClock()
    monitor = LoopHealth(clock=clock)
    with caplog.at_level(logging.WARNING, logger=OPERATION_LOGGER):
        fail_for(monitor, clock, 30)
    assert monitor.failures > MAX_CONSECUTIVE_FAILURES
    assert set(levels(caplog)) == {logging.WARNING}


def test_long_outage_is_error_once_with_traceback(caplog):
    """
    Сбой дольше окна записывается ошибкой с трассировкой один раз, повторы — предупреждения
    """
    clock = FakeClock()
    monitor = LoopHealth(clock=clock)
    with caplog.at_level(logging.WARNING, logger=OPERATION_LOGGER):
        fail_for(monitor, clock, int(TRANSIENT_OUTAGE_SECONDS) + 10)
    recorded = levels(caplog)
    assert recorded.count(logging.ERROR) == 1
    error = next(record for record in caplog.records if record.levelno == logging.ERROR)
    assert error.exc_info is not None
    assert recorded.index(logging.ERROR) == int(TRANSIENT_OUTAGE_SECONDS)


def test_recovery_starts_new_outage(caplog):
    """
    После восстановления новая серия сбоев снова сначала считается временной
    """
    clock = FakeClock()
    monitor = LoopHealth(clock=clock)
    with caplog.at_level(logging.WARNING, logger=OPERATION_LOGGER):
        fail_for(monitor, clock, int(TRANSIENT_OUTAGE_SECONDS) + 1)
        monitor.recover()
        caplog.clear()
        fail_for(monitor, clock, 5)
    assert set(levels(caplog)) == {logging.WARNING}
    assert (monitor.failures, monitor.reported) == (5, False)
