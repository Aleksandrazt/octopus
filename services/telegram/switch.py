"""
Выключатель бота на этом компьютере
"""

import asyncio
from pathlib import Path
from typing import Final

OFF_MARK: Final = "polling-off"


class BotSwitch:
    """
    Принимает ли бот сообщения на этом компьютере; выбор переживает перезапуск

    Telegram отдаёт события одному получателю, поэтому из нескольких компьютеров с одним
    токеном бот включают на одном. Выключенное состояние хранит файл-отметка в своём томе:
    в копии и архивы он не входит, и выбор не переезжает на другой компьютер. Без отметки
    бот включён.
    """

    def __init__(self, folder: Path | None = None) -> None:
        """
        Прочитать выбор из папки; без папки он живёт до перезапуска
        """
        self._mark = folder / OFF_MARK if folder else None
        self._events = {True: asyncio.Event(), False: asyncio.Event()}
        self._events[not (self._mark and self._mark.exists())].set()

    @property
    def enabled(self) -> bool:
        """
        Включён ли бот
        """
        return self._events[True].is_set()

    def turn(self, enabled: bool) -> None:
        """
        Запомнить выбор и разбудить опрос; повторный выбор ничего не меняет
        """
        if self._mark is not None:
            if enabled:
                self._mark.unlink(missing_ok=True)
            else:
                self._mark.parent.mkdir(parents=True, exist_ok=True)
                self._mark.touch()
        self._events[not enabled].clear()
        self._events[enabled].set()

    async def wait(self, enabled: bool) -> None:
        """
        Ждать, пока бот не окажется включён или выключен
        """
        await self._events[enabled].wait()
