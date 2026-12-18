"""
Потребление памяти и процессора текущим процессом без сторонних библиотек
"""

import time
from dataclasses import dataclass
from pathlib import Path
from typing import Final

PROC_STATUS: Final = Path("/proc/self/status")
KIBIBYTE: Final = 1024
RSS_FIELD: Final = "VmRSS:"
PEAK_FIELD: Final = "VmHWM:"


@dataclass(frozen=True, slots=True)
class Memory:
    """
    Занятая сейчас и наибольшая за время работы память процесса в байтах
    """

    current: int | None
    peak: int | None


def read_memory(status_file: Path = PROC_STATUS) -> Memory:
    """
    Память процесса из /proc; вне Linux значений нет
    """
    try:
        lines = status_file.read_text("ascii").splitlines()
    except OSError:
        return Memory(None, None)
    fields: dict[str, int] = {}
    for line in lines:
        parts = line.split()
        if len(parts) > 1 and parts[0] in (RSS_FIELD, PEAK_FIELD):
            fields[parts[0]] = int(parts[1]) * KIBIBYTE
    return Memory(fields.get(RSS_FIELD), fields.get(PEAK_FIELD))


class CpuMeter:
    """
    Доля процессорного времени процесса между двумя замерами
    """

    def __init__(self) -> None:
        """
        Запомнить начальную точку отсчёта
        """
        self._wall = time.monotonic()
        self._cpu = time.process_time()

    def sample(self) -> float | None:
        """
        Проценты одного ядра с прошлого замера; слишком частый замер ничего не сообщает
        """
        wall, cpu = time.monotonic(), time.process_time()
        elapsed = wall - self._wall
        if elapsed <= 0:
            return None
        percent = (cpu - self._cpu) / elapsed * 100
        self._wall, self._cpu = wall, cpu
        return round(percent, 1)
