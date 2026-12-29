"""
Ожидание ввода: после кнопки «Добавить» следующее сообщение пользователя уходит туда,
куда он нацелился
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Final

# Сколько бот ждёт текст или фото после нажатия «Добавить»
WAIT: Final = timedelta(minutes=10)

type Now = Callable[[], datetime]


def utc_now() -> datetime:
    """
    Текущее время в UTC
    """
    return datetime.now(UTC)


class Target(StrEnum):
    """
    Цели ввода помимо разделов быстрой записи: заметка, цитата, мысль и кадр позиции,
    фото без цели, название работы музея или назначения врача для присланных фото,
    картинка, цитата и заметка-пункт плана публикации, фото в папку мудбордов
    """

    NOTE = "nt"
    QUOTE = "q"
    COMMENT = "c"
    FRAME = "f"
    PHOTO = "ph"
    ARTWORK_TITLE = "wt"
    PRESCRIPTION_TITLE = "rt"
    ILLUSTRATION = "il"
    POST_QUOTE = "pq"
    POST_NOTE = "pn"
    MOODBOARD = "mb"


class Expect(StrEnum):
    """
    Что бот ждёт следующим сообщением
    """

    TEXT = "text"
    PHOTO = "photo"
    TEXT_OR_PHOTO = "any"


@dataclass(frozen=True, slots=True)
class Pending:
    """
    Куда положить следующее сообщение: код цели, её аргументы и что принимается

    Для фото без цели в target лежит код «ph», а в args — id файла и подпись.
    """

    target: str
    args: tuple[str, ...] = ()
    expect: Expect = Expect.TEXT
    expires_at: datetime | None = None

    def accepts_text(self) -> bool:
        """
        Подходит ли текст
        """
        return self.expect in (Expect.TEXT, Expect.TEXT_OR_PHOTO)

    def accepts_photo(self) -> bool:
        """
        Подходит ли фото
        """
        return self.expect in (Expect.PHOTO, Expect.TEXT_OR_PHOTO)


class PendingInputs:
    """
    Ожидания по чатам в памяти процесса; перезапуск бота их сбрасывает

    Ожидание одно на чат: новое нажатие «Добавить» заменяет прежнее.
    """

    def __init__(self, now: Now = utc_now, wait: timedelta = WAIT) -> None:
        """
        Запомнить часы и срок ожидания
        """
        self._now = now
        self._wait = wait
        self._by_chat: dict[int, Pending] = {}

    def expect(self, chat_id: int, pending: Pending) -> Pending:
        """
        Начать ждать ввод в чате и вернуть ожидание со сроком
        """
        timed = Pending(pending.target, pending.args, pending.expect, self._now() + self._wait)
        self._by_chat[chat_id] = timed
        return timed

    def current(self, chat_id: int) -> Pending | None:
        """
        Действующее ожидание чата; просроченное забывается
        """
        pending = self._by_chat.get(chat_id)
        if (
            pending is not None
            and pending.expires_at is not None
            and pending.expires_at <= self._now()
        ):
            del self._by_chat[chat_id]
            return None
        return pending

    def clear(self, chat_id: int) -> Pending | None:
        """
        Перестать ждать и вернуть то, что ждали
        """
        pending = self.current(chat_id)
        self._by_chat.pop(chat_id, None)
        return pending
