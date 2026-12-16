"""
Правило повторения регулярного дела: выпадает ли оно на заданный день
"""

from calendar import monthrange
from collections.abc import Callable, Mapping, Sequence
from datetime import date, timedelta
from typing import Final, Protocol

from services.planner.enums import Frequency

DAYS_IN_WEEK: Final = 7


class RecurrenceRule(Protocol):
    """
    Поля регулярного дела, от которых зависит его расписание
    """

    @property
    def frequency(self) -> Frequency:
        """
        Единица повторения
        """
        ...

    @property
    def every(self) -> int:
        """
        Через сколько единиц повторять
        """
        ...

    @property
    def weekdays(self) -> Sequence[int]:
        """
        Дни недели по ISO для недельного повтора
        """
        ...

    @property
    def start_date(self) -> date:
        """
        Первый день расписания
        """
        ...

    @property
    def end_date(self) -> date | None:
        """
        Последний день расписания или None, если дело бессрочное
        """
        ...


def week_start(day: date) -> date:
    """
    Понедельник недели, в которую входит день
    """
    return day - timedelta(days=day.isoweekday() - 1)


def daily(rule: RecurrenceRule, day: date) -> bool:
    """
    Каждые every дней, считая от первого дня
    """
    return (day - rule.start_date).days % rule.every == 0


def weekly(rule: RecurrenceRule, day: date) -> bool:
    """
    В выбранные дни каждой every-й недели, считая от недели первого дня
    """
    weeks = (week_start(day) - week_start(rule.start_date)).days // DAYS_IN_WEEK
    return day.isoweekday() in rule.weekdays and weeks % rule.every == 0


def monthly(rule: RecurrenceRule, day: date) -> bool:
    """
    Каждый every-й месяц в число первого дня; в коротком месяце — в его последний день
    """
    start = rule.start_date
    months = (day.year - start.year) * 12 + day.month - start.month
    last_day = monthrange(day.year, day.month)[1]
    return months % rule.every == 0 and day.day == min(start.day, last_day)


MATCHERS: Final[Mapping[Frequency, Callable[[RecurrenceRule, date], bool]]] = {
    Frequency.DAILY: daily,
    Frequency.WEEKLY: weekly,
    Frequency.MONTHLY: monthly,
}


def occurs_on(rule: RecurrenceRule, day: date) -> bool:
    """
    Сообщить, выпадает ли регулярное дело на день в пределах его расписания
    """
    if day < rule.start_date or (rule.end_date is not None and day > rule.end_date):
        return False
    return MATCHERS[rule.frequency](rule, day)
