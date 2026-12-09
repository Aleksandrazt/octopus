"""
Независимое периодическое выполнение фоновых операций
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Final

MAX_CONSECUTIVE_FAILURES: Final = 3


@dataclass(slots=True)
class LoopHealth:
    """
    Счётчик последовательных ошибок фоновой операции
    """

    failures: int = 0

    @property
    def healthy(self) -> bool:
        """
        Допускает две временные ошибки подряд
        """
        return self.failures < MAX_CONSECUTIVE_FAILURES


async def periodically(
    operation: Callable[[], Awaitable[None]], monitor: LoopHealth, interval: float = 1
) -> None:
    """
    Повторяет операцию до отмены и сбрасывает счётчик при восстановлении
    """
    while True:
        try:
            await operation()
            monitor.failures = 0
        except Exception:
            monitor.failures += 1
            logging.getLogger(operation.__module__).exception(
                "Ошибка операции %s", operation.__name__
            )
        await asyncio.sleep(interval)
