"""
Журнал работы бота: последние события для раздела «Telegram» в интерфейсе
"""

from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from typing import Final

# Журнал живёт в памяти сервиса: последних событий хватает, чтобы понять, что с ботом
JOURNAL_SIZE: Final = 200


class EventKind(StrEnum):
    """
    Что произошло: команда, кнопка, отправка из приложения, чужой человек, сбой, подключение
    """

    COMMAND = "command"
    BUTTON = "button"
    SHARED = "shared"
    IGNORED = "ignored"
    ERROR = "error"
    CONNECTED = "connected"


@dataclass(frozen=True, slots=True)
class JournalEntry:
    """
    Событие журнала: время, вид и описание без секретов
    """

    at: datetime
    kind: EventKind
    text: str


class BotJournal:
    """
    Последние события бота, новые в конце; старые вытесняются
    """

    def __init__(
        self, size: int = JOURNAL_SIZE, now: Callable[[], datetime] = lambda: datetime.now(UTC)
    ) -> None:
        """
        Пустой журнал заданного размера
        """
        self._entries: deque[JournalEntry] = deque(maxlen=size)
        self._now = now

    def record(self, kind: EventKind, text: str) -> None:
        """
        Записать событие
        """
        self._entries.append(JournalEntry(self._now(), kind, text))

    def latest(self, limit: int) -> list[JournalEntry]:
        """
        Последние события, сначала новые
        """
        return list(reversed(self._entries))[:limit]
