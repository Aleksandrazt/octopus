"""
Разбор событий iCalendar за день с раскрытием повторяющихся событий
"""

import logging
from collections.abc import Iterable
from datetime import date, datetime, time, timedelta
from typing import Final
from zoneinfo import ZoneInfo

import recurring_ical_events
from icalendar import Calendar, Component

from services.planner.contracts import CalendarEvent

logger = logging.getLogger(__name__)

UNTITLED: Final = "Без названия"
CANCELLED: Final = "CANCELLED"


def day_bounds(day: date, zone: ZoneInfo) -> tuple[datetime, datetime]:
    """
    Начало дня и начало следующего дня в часовом поясе
    """
    start = datetime.combine(day, time.min, zone)
    return start, datetime.combine(day + timedelta(days=1), time.min, zone)


def local_moment(value: date | datetime | None, zone: ZoneInfo) -> datetime | None:
    """
    Время события в часовом поясе дня; время без пояса считается местным
    """
    if not isinstance(value, datetime):
        return None
    return value.replace(tzinfo=zone) if value.tzinfo is None else value.astimezone(zone)


def text(component: Component, name: str) -> str | None:
    """
    Текстовое свойство без пробелов по краям или None, если оно пустое
    """
    value = component.get(name)
    if value is None:
        return None
    return str(value).strip() or None


def to_event(component: Component, calendar: str | None, zone: ZoneInfo) -> CalendarEvent:
    """
    Событие дня из компонента VEVENT
    """
    start = component.decoded("DTSTART")
    end = component.decoded("DTEND") if "DTEND" in component else None
    all_day = not isinstance(start, datetime)
    return CalendarEvent(
        uid=text(component, "UID") or "",
        title=text(component, "SUMMARY") or UNTITLED,
        calendar=calendar,
        location=text(component, "LOCATION"),
        all_day=all_day,
        start=None if all_day else local_moment(start, zone),
        end=None if all_day else local_moment(end, zone),
    )


def document_events(
    document: str, start: datetime, end: datetime, calendar: str | None, zone: ZoneInfo
) -> list[CalendarEvent]:
    """
    События промежутка из одного документа; битый документ даёт пустой список

    Одно событие с ошибкой в записи iCloud не должно скрывать остальные события и дела дня.
    """
    try:
        components = recurring_ical_events.of(Calendar.from_ical(document)).between(start, end)
        return [
            to_event(component, calendar, zone)
            for component in components
            if text(component, "STATUS") != CANCELLED
        ]
    except (ValueError, KeyError, TypeError):
        logger.warning("Пропущен документ календаря, который не удалось разобрать")
        return []


def day_events(
    documents: Iterable[str], day: date, zone: ZoneInfo, calendar: str | None
) -> list[CalendarEvent]:
    """
    События дня из документов iCalendar одного календаря, без отменённых
    """
    start, end = day_bounds(day, zone)
    return [
        event
        for document in documents
        for event in document_events(document, start, end, calendar, zone)
    ]
