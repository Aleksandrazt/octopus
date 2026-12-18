"""
Журнал работы бота: последние события для раздела «Telegram» в интерфейсе
"""

import logging
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from typing import Final

# Журнал живёт в памяти сервиса: последних событий хватает, чтобы понять, что с ботом
JOURNAL_SIZE: Final = 200

logger = logging.getLogger(__name__)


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


# Уровень logging события бота в общем журнале сервиса; текст события уже говорит, что это
KIND_LEVELS: Final[Mapping[EventKind, int]] = {
    EventKind.IGNORED: logging.WARNING,
    EventKind.ERROR: logging.ERROR,
}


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
        Записать событие и передать его в общий журнал сервиса
        """
        self._entries.append(JournalEntry(self._now(), kind, text))
        logger.log(KIND_LEVELS.get(kind, logging.INFO), text)

    def latest(self, limit: int) -> list[JournalEntry]:
        """
        Последние события, сначала новые
        """
        return list(reversed(self._entries))[:limit]
