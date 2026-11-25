"""
Периодическое выполнение фоновых операций
"""

import asyncio
import logging
from dataclasses import dataclass
from functools import wraps


@dataclass
class LoopHealth:
    """
    Состояние последней попытки фоновой операции
    """

    healthy: bool = True


def periodically(interval: float):
    """
    Повторяет фоновую операцию с паузой и журналированием временных ошибок
    """

    def decorate(operation):
        """
        Оборачивает один цикл работы фонового обработчика
        """

        @wraps(operation)
        async def wrapped(*args, monitor: LoopHealth | None = None, **kwargs):
            """
            Запускает операцию до отмены фоновой задачи
            """
            while True:
                try:
                    await operation(*args, **kwargs)
                    if monitor:
                        monitor.healthy = True
                except Exception:
                    if monitor:
                        monitor.healthy = False
                    logging.getLogger(operation.__module__).exception(
                        "Ошибка фоновой операции %s", operation.__name__
                    )
                await asyncio.sleep(interval)

        return wrapped

    return decorate
