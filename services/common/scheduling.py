"""
Независимое периодическое выполнение фоновых операций
"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Final

MAX_CONSECUTIVE_FAILURES: Final = 3
# Сколько длится сбой, который ещё списывается на перезапуск базы или брокера. Операции
# повторяются каждую секунду, и три попытки подряд проходят раньше, чем Postgres поднимется
TRANSIENT_OUTAGE_SECONDS: Final = 60.0


@dataclass(slots=True)
class LoopHealth:
    """
    Счётчик последовательных ошибок фоновой операции и начало текущего сбоя
    """

    failures: int = 0
    # Когда началась текущая серия ошибок по часам clock; None — операция работает
    failing_since: float | None = None
    # Записана ли текущая серия в журнал ошибкой: повторы той же серии ошибкой не пишутся
    reported: bool = False
    clock: Callable[[], float] = field(default=time.monotonic, repr=False)

    @property
    def healthy(self) -> bool:
        """
        Допускает две временные ошибки подряд
        """
        return self.failures < MAX_CONSECUTIVE_FAILURES

    @property
    def outage_is_short(self) -> bool:
        """
        Текущий сбой длится меньше TRANSIENT_OUTAGE_SECONDS
        """
        started = self.failing_since
        return started is None or self.clock() - started < TRANSIENT_OUTAGE_SECONDS

    def fail(self) -> None:
        """
        Учесть ещё одну ошибку подряд и запомнить начало серии
        """
        self.failures += 1
        if self.failing_since is None:
            self.failing_since = self.clock()

    def recover(self) -> None:
        """
        Операция снова работает: серия ошибок закончилась
        """
        self.failures = 0
        self.failing_since = None
        self.reported = False


async def periodically(
    operation: Callable[[], Awaitable[None]], monitor: LoopHealth, interval: float = 1
) -> None:
    """
    Повторяет операцию до отмены и сбрасывает счётчик при восстановлении
    """
    while True:
        try:
            await operation()
            monitor.recover()
        except Exception as error:
            monitor.fail()
            report_failure(operation, monitor, error)
        await asyncio.sleep(interval)


def report_failure(
    operation: Callable[[], Awaitable[None]], monitor: LoopHealth, error: Exception
) -> None:
    """
    Записать сбой операции: временный — предупреждением, устойчивый — ошибкой

    Пока база или брокер перезапускаются вместе со стендом, сбои проходят сами, и в
    журнале ошибок им не место. Ошибкой с трассировкой серия записывается один раз —
    когда она длится дольше TRANSIENT_OUTAGE_SECONDS и цикл перестал быть здоровым;
    дальнейшие повторы той же серии остаются предупреждениями.
    """
    logger = logging.getLogger(operation.__module__)
    if monitor.reported or monitor.healthy or monitor.outage_is_short:
        logger.warning(
            "Временный сбой операции %s (%s подряд): %s",
            operation.__name__,
            monitor.failures,
            error,
        )
        return
    monitor.reported = True
    logger.error("Ошибка операции %s", operation.__name__, exc_info=error)
