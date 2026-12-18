"""
Контракты API собранного дня: дела, события календаря и подсказки
"""

from datetime import date, datetime
from typing import Annotated, Final
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AfterValidator, BaseModel, ConfigDict

from services.planner.enums import PlanSource
from services.planner.schema.plan import ReadPlanItem

DEFAULT_TIMEZONE: Final = "UTC"


def time_zone(name: str) -> str:
    """
    Проверить, что часовой пояс есть в базе IANA
    """
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("Неизвестный часовой пояс") from None
    return name


TimeZoneName = Annotated[str, AfterValidator(time_zone)]


class DayQuery(BaseModel):
    """
    Параметры дня: часовой пояс, в котором показывать события календаря
    """

    tz: TimeZoneName = DEFAULT_TIMEZONE


class ReadCalendarEvent(BaseModel):
    """
    Событие календаря; у события на весь день нет времени начала и конца
    """

    model_config = ConfigDict(from_attributes=True)

    uid: str
    title: str
    calendar: str | None
    location: str | None
    all_day: bool
    start: datetime | None
    end: datetime | None


class CalendarState(BaseModel):
    """
    События дня, состояние подключения календаря и время последней синхронизации

    Без синхронизации synced_at пустой: календарь не подключён или ни разу не ответил.
    """

    connected: bool
    error: str | None
    events: list[ReadCalendarEvent]
    synced_at: datetime | None = None


class DayPlan(BaseModel):
    """
    План дня: свои дела, повторения регулярных дел и события календаря
    """

    day: date
    items: list[ReadPlanItem]
    calendar: CalendarState


class ReadSuggestion(BaseModel):
    """
    Готовое дело, которое можно добавить в план одним нажатием
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    hint: str | None
    source: PlanSource
    source_ref: str


class ReadSuggestionGroup(BaseModel):
    """
    Группа подсказок одного вида, например «Читаю» или «Заготовки»
    """

    model_config = ConfigDict(from_attributes=True)

    key: str
    title: str
    items: list[ReadSuggestion]


class SourceFailure(BaseModel):
    """
    Источник подсказок, который не ответил
    """

    model_config = ConfigDict(from_attributes=True)

    source: str
    error: str


class SuggestionsResponse(BaseModel):
    """
    Подсказки из подключённых разделов и источники, которые не ответили
    """

    model_config = ConfigDict(from_attributes=True)

    groups: list[ReadSuggestionGroup]
    failures: list[SourceFailure]
