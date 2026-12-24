"""
Контракты API бота Telegram
"""

from datetime import date, datetime
from typing import Annotated, Final
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from services.telegram.journal import JOURNAL_SIZE, EventKind

MESSAGE_LENGTH: Final = 4000


def time_zone(name: str) -> str:
    """
    Проверить, что часовой пояс есть в базе IANA
    """
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("Неизвестный часовой пояс") from None
    return name


class SendMessage(BaseModel):
    """
    Текст, который сервис или пользователь отправляет в бота
    """

    text: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MESSAGE_LENGTH)
    ]


class ShareDay(BaseModel):
    """
    День плана для отправки и часовой пояс событий календаря
    """

    day: date
    tz: Annotated[str, AfterValidator(time_zone)] | None = None


class Delivered(BaseModel):
    """
    Скольким пользователям ушло сообщение
    """

    recipients: int


class SwitchBot(BaseModel):
    """
    Включить или выключить бота на этом компьютере
    """

    enabled: bool


class BotStatus(BaseModel):
    """
    Состояние бота для интерфейса: включён ли, настроен ли, имя, последний опрос и ошибка
    """

    enabled: bool
    configured: bool
    username: str | None
    polled_at: datetime | None
    error: str | None


class JournalQuery(BaseModel):
    """
    Сколько последних событий журнала вернуть
    """

    limit: Annotated[int, Field(ge=1, le=JOURNAL_SIZE)] = 50


class ReadJournalEntry(BaseModel):
    """
    Событие журнала бота
    """

    model_config = ConfigDict(from_attributes=True)

    at: datetime
    kind: EventKind
    text: str
