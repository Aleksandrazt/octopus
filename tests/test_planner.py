"""
Проверки правил, адаптеров и API планов на день
"""

import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from itertools import cycle
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from pydantic import ValidationError

from services.common.errors import IntegrationUnavailable
from services.common.secrets import ServiceRecord
from services.planner.calendar import caldav
from services.planner.calendar.account import Account, AppleAccounts
from services.planner.calendar.caldav import ERROR_AUTH, CalDavCalendar
from services.planner.calendar.ics import day_events
from services.planner.config import PlannerConfig
from services.planner.contracts import (
    CalendarDay,
    CalendarEvent,
    CalendarSnapshot,
    CalendarUnavailableError,
    SourceUnavailableError,
    Suggestion,
    SuggestionGroup,
)
from services.planner.enums import Frequency, PlanSource
from services.planner.recurrence import occurs_on
from services.planner.schema.day import DayQuery
from services.planner.schema.plan import (
    TITLE_LENGTH,
    CreatePlanItem,
    CreateRoutine,
    UpdatePlanItem,
    UpdateRoutine,
)
from services.planner.service import ERROR_CALENDAR_SLOW, CalendarDays, SuggestionService
from services.planner.suggestions import (
    HttpCare,
    HttpNotes,
    HttpProjects,
    HttpPublications,
    HttpRoadmap,
    HttpTracker,
)
from tests.postgres import migrate_service

MOSCOW = ZoneInfo("Europe/Moscow")
DAY = date(2026, 12, 16)


@dataclass(frozen=True)
class Rule:
    """
    Правило повторения для проверок без базы
    """

    frequency: Frequency
    start_date: date
    every: int = 1
    weekdays: list[int] = field(default_factory=list)
    end_date: date | None = None


@pytest.mark.parametrize(
    ("rule", "day", "expected"),
    [
        (Rule(Frequency.DAILY, date(2026, 12, 1)), date(2026, 12, 9), True),
        (Rule(Frequency.DAILY, date(2026, 12, 1), every=3), date(2026, 12, 7), True),
        (Rule(Frequency.DAILY, date(2026, 12, 1), every=3), date(2026, 12, 8), False),
        (Rule(Frequency.DAILY, date(2026, 12, 10)), date(2026, 12, 9), False),
        (
            Rule(Frequency.DAILY, date(2026, 12, 1), end_date=date(2026, 12, 5)),
            date(2026, 12, 6),
            False,
        ),
        # Понедельник 14 декабря и среда 16-го; через неделю — снова понедельник
        (Rule(Frequency.WEEKLY, date(2026, 12, 16), weekdays=[1]), date(2026, 12, 21), True),
        (Rule(Frequency.WEEKLY, date(2026, 12, 16), weekdays=[1]), date(2026, 12, 22), False),
        (
            Rule(Frequency.WEEKLY, date(2026, 12, 16), every=2, weekdays=[1, 3]),
            date(2026, 12, 21),
            False,
        ),
        (
            Rule(Frequency.WEEKLY, date(2026, 12, 16), every=2, weekdays=[1, 3]),
            date(2026, 12, 28),
            True,
        ),
        (Rule(Frequency.MONTHLY, date(2026, 1, 31)), date(2027, 2, 28), True),
        (Rule(Frequency.MONTHLY, date(2026, 1, 31)), date(2026, 3, 31), True),
        (Rule(Frequency.MONTHLY, date(2026, 1, 15), every=2), date(2026, 2, 15), False),
        (Rule(Frequency.MONTHLY, date(2026, 1, 15), every=2), date(2026, 3, 15), True),
    ],
)
def test_occurs_on(rule, day, expected):
    """
    Повторять по дням, по выбранным дням недели и по числу месяца в пределах срока
    """
    assert occurs_on(rule, day) is expected


def test_item_schema_checks_time_and_source():
    """
    Отклонить конец без начала, конец раньше начала и повторение, созданное через API
    """
    item = CreatePlanItem(day=DAY, title=" Уборка ", start_time="10:00", end_time="11:30")
    assert item.title == "Уборка" and item.end_time == time(11, 30)
    for times in ({"end_time": "10:00"}, {"start_time": "10:00", "end_time": "09:00"}):
        with pytest.raises(ValidationError):
            CreatePlanItem(day=DAY, title="x", **times)
    with pytest.raises(ValidationError):
        CreatePlanItem(day=DAY, title="x", source="routine")
    assert CreatePlanItem(day=DAY, title="x", source="diary", source_ref="t").source == "diary"
    assert UpdatePlanItem(done=True).model_dump(exclude_unset=True) == {"done": True}
    with pytest.raises(ValidationError):
        UpdatePlanItem(title=None)


def test_routine_schema_checks_schedule():
    """
    Потребовать дни недели у недельного повтора и упорядочить их без повторов
    """
    routine = CreateRoutine(title="Генуборка", frequency="weekly", weekdays=[3, 1, 1])
    assert routine.weekdays == [1, 3] and routine.start_date is None
    with pytest.raises(ValidationError):
        CreateRoutine(title="x", frequency="weekly")
    with pytest.raises(ValidationError):
        CreateRoutine(title="x", frequency="daily", every=0)
    with pytest.raises(ValidationError):
        CreateRoutine(title="x", frequency="daily", start_date="2026-12-10", end_date="2026-12-01")
    with pytest.raises(ValidationError):
        UpdateRoutine(frequency="weekly", weekdays=[])
    assert DayQuery(tz="Europe/Moscow").tz == "Europe/Moscow"
    with pytest.raises(ValidationError):
        DayQuery(tz="Марс/Олимп")


CALENDAR_ICS = """BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//RU
BEGIN:VEVENT
UID:standup
DTSTART:20261216T060000Z
DTEND:20261216T063000Z
SUMMARY:Созвон
LOCATION:Zoom
END:VEVENT
BEGIN:VEVENT
UID:birthday
DTSTART;VALUE=DATE:20261216
DTEND;VALUE=DATE:20261217
SUMMARY:День рождения
END:VEVENT
BEGIN:VEVENT
UID:dance
DTSTART;TZID=Europe/Moscow:20261202T190000
DTEND;TZID=Europe/Moscow:20261202T203000
RRULE:FREQ=WEEKLY;BYDAY=WE
SUMMARY:Танцы
END:VEVENT
BEGIN:VEVENT
UID:cancelled
DTSTART:20261216T100000Z
DTEND:20261216T110000Z
STATUS:CANCELLED
SUMMARY:Отменено
END:VEVENT
BEGIN:VEVENT
UID:tomorrow
DTSTART:20261217T100000Z
DTEND:20261217T110000Z
SUMMARY:Завтра
END:VEVENT
END:VCALENDAR
"""


def test_day_events_expand_recurrence_and_convert_zone():
    """
    Раскрыть повторяющееся событие, перевести время в пояс дня и пропустить отменённое
    """
    events = {event.uid: event for event in day_events([CALENDAR_ICS], DAY, MOSCOW, "Личный")}
    assert set(events) == {"standup", "birthday", "dance"}
    standup = events["standup"]
    assert standup.start == datetime(2026, 12, 16, 9, 0, tzinfo=MOSCOW)
    assert standup.location == "Zoom" and standup.calendar == "Личный"
    assert events["birthday"].all_day and events["birthday"].start is None
    assert events["dance"].start == datetime(2026, 12, 16, 19, 0, tzinfo=MOSCOW)


ROOT_URL = "https://caldav.test/"
PRINCIPAL = """<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/</d:href>
<d:propstat><d:prop><d:current-user-principal><d:href>/123/principal/</d:href>
</d:current-user-principal></d:prop></d:propstat></d:response></d:multistatus>"""
HOME = """<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"
xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/123/principal/</d:href>
<d:propstat><d:prop><c:calendar-home-set><d:href>https://p1.caldav.test/123/calendars/</d:href>
</c:calendar-home-set></d:prop></d:propstat></d:response></d:multistatus>"""
CALENDARS = """<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"
xmlns:c="urn:ietf:params:xml:ns:caldav">
<d:response><d:href>/123/calendars/</d:href><d:propstat><d:prop>
<d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
<d:response><d:href>/123/calendars/home/</d:href><d:propstat><d:prop>
<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Дом</d:displayname>
<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
</d:prop></d:propstat></d:response>
<d:response><d:href>/123/calendars/tasks/</d:href><d:propstat><d:prop>
<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Задачи</d:displayname>
<c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>
</d:prop></d:propstat></d:response></d:multistatus>"""


def report(ics: str) -> str:
    """
    Ответ REPORT с одним документом iCalendar
    """
    return (
        '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" '
        'xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/123/calendars/home/1.ics'
        f"</d:href><d:propstat><d:prop><c:calendar-data>{ics}</c:calendar-data></d:prop>"
        "</d:propstat></d:response></d:multistatus>"
    )


class Records:
    """
    Записи Credentials для проверок календаря
    """

    def __init__(self, records: dict[str, ServiceRecord], error: bool = False) -> None:
        """
        Запомнить записи по ключам и признак недоступности хранилища
        """
        self.records = records
        self.error = error

    async def record(self, key: str) -> ServiceRecord | None:
        """
        Вернуть запись по ключу или сообщить о недоступности
        """
        if self.error:
            raise IntegrationUnavailable("Credentials недоступен")
        return self.records.get(key)


ACCOUNT = Account("me@icloud.test", "abcd-efgh-ijkl-mnop")
APPLE = {"appleid": ServiceRecord(value=" abcd-efgh-ijkl-mnop ", username="me@icloud.test")}


def accounts(records: dict[str, ServiceRecord]):
    """
    Учётные записи Apple из записей Credentials
    """
    return AppleAccounts(Records(records), "appleid")


@pytest.mark.anyio
async def test_apple_account_from_login_record():
    """
    Взять Apple ID из логина записи; без записи календаря нет, без логина — подсказать
    """
    account = await accounts(APPLE).account()
    assert account == Account("me@icloud.test", "abcd-efgh-ijkl-mnop")
    assert await accounts({}).account() is None
    without_login = {"appleid": ServiceRecord(value="pass")}
    with pytest.raises(CalendarUnavailableError, match="нет логина"):
        await accounts(without_login).account()
    with pytest.raises(CalendarUnavailableError, match="Хранилище"):
        await AppleAccounts(Records({}, error=True), "appleid").account()


def apple_environment(monkeypatch, credentials_url: str) -> PlannerConfig:
    """
    Настройки Planner с адресом Credentials и учётной записью iCloud в окружении
    """
    monkeypatch.setenv("CREDENTIALS_URL", credentials_url)
    monkeypatch.setenv("CREDENTIALS_TOKEN", "planner-token")
    monkeypatch.delenv("APPLE_CREDENTIALS_KEY", raising=False)
    monkeypatch.setenv("APPLE_ID", " env@icloud.test ")
    monkeypatch.setenv("APPLE_APP_PASSWORD", "pass")
    return PlannerConfig.from_env()


def refuse_credentials(request: httpx.Request) -> httpx.Response:
    """
    Credentials без адреса не должен вызываться
    """
    raise AssertionError("Credentials не должен вызываться")


def credentials_down(request: httpx.Request) -> httpx.Response:
    """
    Credentials не запущен: соединение не устанавливается
    """
    raise httpx.ConnectError("connection refused", request=request)


@pytest.mark.anyio
async def test_apple_account_from_environment_without_credentials_url(monkeypatch):
    """
    Без адреса Credentials календарь берёт APPLE_ID и APPLE_APP_PASSWORD из окружения
    """
    from services.planner.main import apple_accounts

    config = apple_environment(monkeypatch, "")
    assert config.credentials_token == ""
    async with httpx.AsyncClient(transport=httpx.MockTransport(refuse_credentials)) as http:
        account = await apple_accounts(http, config).account()
    assert account == Account("env@icloud.test", "pass")


@pytest.mark.anyio
async def test_apple_account_from_environment_when_credentials_is_down(monkeypatch):
    """
    Недоступный Credentials не ломает календарь: учётная запись берётся из окружения
    """
    from services.planner.main import apple_accounts

    config = apple_environment(monkeypatch, "http://credentials:8000")
    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials_down)) as http:
        account = await apple_accounts(http, config).account()
    assert account == Account("env@icloud.test", "pass")


@pytest.mark.anyio
async def test_apple_account_prefers_credentials_record(monkeypatch):
    """
    Запись Credentials важнее окружения; без записи там берётся окружение
    """
    from services.planner.main import apple_accounts

    config = apple_environment(monkeypatch, "http://credentials:8000")
    stored = {"value": "abcd-efgh-ijkl-mnop", "username": "me@icloud.test", "fields": {}}
    answers = iter([httpx.Response(200, json=stored), httpx.Response(404)])
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: next(answers))
    ) as http:
        accounts = apple_accounts(http, config)
        assert await accounts.account() == ACCOUNT
        assert await accounts.account() == Account("env@icloud.test", "pass")


@pytest.mark.anyio
async def test_apple_account_reports_down_credentials_without_environment(monkeypatch):
    """
    Без Credentials и без переменных окружения календарь сообщает о недоступном хранилище
    """
    from services.planner.main import apple_accounts

    config = apple_environment(monkeypatch, "http://credentials:8000")
    monkeypatch.delenv("APPLE_APP_PASSWORD")
    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials_down)) as http:
        with pytest.raises(CalendarUnavailableError, match="Хранилище"):
            await apple_accounts(http, config).account()


def caldav_server(seen: list[tuple[str, str]], status: int = 207):
    """
    Сервер CalDAV: находит учётную запись, два календаря и события календаря «Дом»
    """
    answers = {
        ("PROPFIND", "https://caldav.test/"): PRINCIPAL,
        ("PROPFIND", "https://caldav.test/123/principal/"): HOME,
        ("PROPFIND", "https://p1.caldav.test/123/calendars/"): CALENDARS,
        ("REPORT", "https://p1.caldav.test/123/calendars/home/"): report(CALENDAR_ICS),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        """
        Ответить на запрос WebDAV и запомнить его
        """
        seen.append((request.method, str(request.url)))
        assert request.headers["authorization"].startswith("Basic ")
        if status != 207:
            return httpx.Response(status)
        return httpx.Response(207, text=answers[(request.method, str(request.url))])

    return httpx.MockTransport(handler)


@pytest.mark.anyio
async def test_caldav_reads_day_events_and_caches_calendars():
    """
    Найти календари с событиями, прочитать день и не искать календари повторно
    """
    seen: list[tuple[str, str]] = []
    async with httpx.AsyncClient(transport=caldav_server(seen)) as http:
        calendar = CalDavCalendar(http, ROOT_URL)
        events = await calendar.events(ACCOUNT, DAY, MOSCOW)
        assert [event.uid for event in events] == ["birthday", "standup", "dance"]
        assert {event.calendar for event in events} == {"Дом"}
        await calendar.events(ACCOUNT, DAY, MOSCOW)
    reports = [request for request in seen if request[0] == "REPORT"]
    assert len(seen) == 5 and len(reports) == 2


def test_day_events_skip_broken_documents():
    """
    Пропустить документ, который не разбирается, и оставить события остальных
    """
    events = day_events(["это не iCalendar", CALENDAR_ICS], DAY, MOSCOW, None)
    assert {event.uid for event in events} == {"standup", "birthday", "dance"}


@pytest.mark.anyio
async def test_caldav_follows_redirects_with_credentials_in_domain():
    """
    Пройти переадресацию на другой сервер того же домена, не теряя вход
    """
    seen: list[tuple[str, str]] = []
    server = caldav_server(seen)

    def handler(request: httpx.Request) -> httpx.Response:
        """
        Перевести первый запрос на сервер p1 того же домена
        """
        if str(request.url) == ROOT_URL:
            return httpx.Response(301, headers={"location": "https://p1.caldav.test/"})
        if request.url.host == "p1.caldav.test" and request.url.path in ("/", "/123/principal/"):
            moved = request.url.copy_with(host="caldav.test")
            request = httpx.Request(request.method, moved, headers=request.headers)
        return server.handle_request(request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        events = await CalDavCalendar(http, ROOT_URL).events(ACCOUNT, DAY, MOSCOW)
    assert len(events) == 3


@pytest.mark.anyio
async def test_caldav_refuses_redirect_to_foreign_host():
    """
    Не отправлять пароль приложения на хост вне домена CalDAV
    """
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        """
        Перенаправить на чужой хост и запомнить, куда пришли запросы
        """
        seen.append(request.url.host)
        return httpx.Response(302, headers={"location": "https://evil.example/steal"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        with pytest.raises(CalendarUnavailableError, match="незнакомый адрес"):
            await CalDavCalendar(http, ROOT_URL).events(ACCOUNT, DAY, MOSCOW)
    assert seen == ["caldav.test"]


def answering(principal: str | bytes, seen: list[str]) -> httpx.MockTransport:
    """
    Сервер, который на любой запрос отвечает principal и запоминает хосты
    """

    def handler(request: httpx.Request) -> httpx.Response:
        """
        Ответить заданным XML
        """
        seen.append(request.url.host)
        body = principal if isinstance(principal, bytes) else principal.encode()
        return httpx.Response(207, content=body)

    return httpx.MockTransport(handler)


@pytest.mark.anyio
async def test_caldav_refuses_foreign_href_before_sending_password():
    """
    Адрес учётной записи из ответа на чужом хосте не получает пароль приложения
    """
    seen: list[str] = []
    foreign = PRINCIPAL.replace("/123/principal/", "https://evil.example/123/principal/")
    async with httpx.AsyncClient(transport=answering(foreign, seen)) as http:
        with pytest.raises(CalendarUnavailableError, match="незнакомом адресе"):
            await CalDavCalendar(http, ROOT_URL).events(ACCOUNT, DAY, MOSCOW)
    assert seen == ["caldav.test"]


@pytest.mark.anyio
@pytest.mark.parametrize(
    "document",
    [
        '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaa">]><d:multistatus xmlns:d="DAV:"/>',
        '<?xml version="1.0" encoding="utf-16"?><d:multistatus xmlns:d="DAV:"/>',
    ],
)
async def test_caldav_rejects_dtd_and_foreign_encodings(document):
    """
    DTD с сущностями и ответ не в UTF-8 не разбираются
    """
    seen: list[str] = []
    body = document.encode("utf-16") if "utf-16" in document else document
    async with httpx.AsyncClient(transport=answering(body, seen)) as http:
        with pytest.raises(CalendarUnavailableError, match="непонятный ответ"):
            await CalDavCalendar(http, ROOT_URL).events(ACCOUNT, DAY, MOSCOW)


@pytest.mark.anyio
async def test_caldav_stops_reading_huge_response(monkeypatch):
    """
    Ответ больше предела не читается в память целиком
    """
    monkeypatch.setattr(caldav, "MAX_RESPONSE_BYTES", 1024)
    seen: list[str] = []
    huge = PRINCIPAL.replace("<d:href>/</d:href>", "<d:href>/</d:href>" + " " * 4096)
    async with httpx.AsyncClient(transport=answering(huge, seen)) as http:
        with pytest.raises(CalendarUnavailableError, match="слишком большой"):
            await CalDavCalendar(http, ROOT_URL).events(ACCOUNT, DAY, MOSCOW)


@pytest.mark.anyio
async def test_caldav_reports_rejected_credentials():
    """
    Неверный пароль приложения — понятная ошибка
    """
    seen: list[tuple[str, str]] = []
    async with httpx.AsyncClient(transport=caldav_server(seen, status=401)) as http:
        with pytest.raises(CalendarUnavailableError, match=ERROR_AUTH):
            await CalDavCalendar(http, ROOT_URL).events(ACCOUNT, DAY, MOSCOW)


TRACKER_ITEMS = {
    "in_progress": [
        {"id_": "b1", "kind": "book", "title": "Дюна", "progress": 120, "progress_total": 600},
        {"id_": "s1", "kind": "series", "title": "Тьма", "progress": 4, "progress_total": None},
        {"id_": "g1", "kind": "game", "title": "Hades", "progress": None},
        {
            "id_": "a1",
            "kind": "audiobook",
            "title": "Пикник",
            "progress": 3,
            "progress_total": 12,
        },
    ],
    "planned": [
        {"id_": "m1", "kind": "movie", "title": "Солярис", "creator": "Андрей Тарковский"},
        {"id_": "m2", "kind": "movie", "title": "Солярис", "creator": "Стивен Содерберг"},
        {"id_": "m3", "kind": "movie", "title": "Сталкер", "creator": "  "},
        {"id_": "b2", "kind": "book", "title": "Пикник", "creator": None},
    ],
}
PUBLICATIONS = {
    "in_progress": [{"id_": "p1", "title": "Итоги года"}],
    "draft": [{"id_": "p2", "title": None}],
}


def listing(request: httpx.Request) -> httpx.Response:
    """
    Списки трекера и публикаций по статусу
    """
    status = request.url.params["status"]
    assert request.url.params["sort_by"] == "updated_at"
    source = TRACKER_ITEMS if request.url.path == "/tracker/items" else PUBLICATIONS
    return httpx.Response(200, json={"items": source[status], "next_cursor": None})


@pytest.mark.anyio
async def test_suggestions_from_tracker_and_publications():
    """
    Сгруппировать текущее по видам, добавить «Хочу», публикации в работе и заготовки
    """
    async with httpx.AsyncClient(transport=httpx.MockTransport(listing)) as http:
        service = SuggestionService(
            [HttpTracker(http, "http://tracker.test"), HttpPublications(http, "http://pub.test")],
            BUDGET,
        )
        result = await service.collect()
    groups = {group.key: group for group in result.groups}
    assert list(groups) == [
        "reading",
        "listening",
        "watching",
        "playing",
        "wanted",
        "publications_in_progress",
        "publication_drafts",
    ]
    book = groups["reading"].items[0]
    assert book.title == "Почитать «Дюна»" and book.hint == "стр. 120 из 600"
    assert book.source == "tracker" and book.source_ref == "b1"
    assert groups["watching"].items[0].hint == "серия 4"
    listening = groups["listening"].items[0]
    assert (listening.title, listening.hint) == ("Послушать «Пикник»", "глава 3 из 12")
    assert groups["playing"].items[0].title == "Поиграть в «Hades»"
    # Одинаковые названия в «Хочу» различаются автором; пустой автор пометку не даёт
    assert [(item.title, item.hint) for item in groups["wanted"].items] == [
        ("Посмотреть «Солярис»", "Андрей Тарковский"),
        ("Посмотреть «Солярис»", "Стивен Содерберг"),
        ("Посмотреть «Сталкер»", None),
        ("Почитать «Пикник»", None),
    ]
    assert groups["publications_in_progress"].items[0].title == "Доработать «Итоги года»"
    assert groups["publication_drafts"].items[0].title == "Написать пост без названия"
    assert result.failures == []


BUDGET = 5
SHORT_BUDGET = 0.05


class SlowSource:
    """
    Источник подсказок, который отвечает дольше бюджета
    """

    name = "publications"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Ждать дольше бюджета
        """
        await asyncio.sleep(1)
        return []


class FakeCalendar:
    """
    Календарь с готовым ответом, который считает обращения
    """

    def __init__(self, events=(), error: str | None = None, delay: float = 0) -> None:
        """
        Запомнить ответ, ошибку и задержку
        """
        self.answer = list(events)
        self.error = error
        self.delay = delay
        self.calls: list[tuple[str, date, str, bool]] = []

    async def events(self, account: Account, day: date, zone: ZoneInfo, *, fresh: bool = False):
        """
        Ответить событиями или ошибкой после задержки
        """
        self.calls.append((account.user, day, zone.key, fresh))
        await asyncio.sleep(self.delay)
        if self.error:
            raise CalendarUnavailableError(self.error)
        return self.answer


class FixedAccounts:
    """
    Учётная запись, которой нет или хранилище которой недоступно
    """

    def __init__(self, account: Account | None = ACCOUNT, error: bool = False) -> None:
        """
        Запомнить ответ
        """
        self.value = account
        self.error = error

    async def account(self) -> Account | None:
        """
        Вернуть учётную запись или сообщить о недоступности хранилища
        """
        if self.error:
            raise CalendarUnavailableError("Хранилище учётных данных недоступно")
        return self.value


class MemorySnapshots:
    """
    Сохранённые события дня в памяти вместо базы
    """

    def __init__(self) -> None:
        """
        Начать с пустого хранилища
        """
        self.saved: dict[tuple[str, date, str], CalendarSnapshot] = {}

    async def get(self, account: str, day: date, zone: str) -> CalendarSnapshot | None:
        """
        Вернуть сохранённое
        """
        return self.saved.get((account, day, zone))

    async def save(self, account: str, day: date, zone: str, snapshot: CalendarSnapshot) -> None:
        """
        Сохранить или заменить
        """
        self.saved[(account, day, zone)] = snapshot


class MemoryEngine:
    """
    Транзакции без базы для проверок сценариев календаря
    """

    @asynccontextmanager
    async def transaction(self):
        """
        Открыть пустую транзакцию
        """
        yield None


SYNCED = [datetime(2026, 12, 16, 9, 0, tzinfo=UTC), datetime(2026, 12, 16, 15, 30, tzinfo=UTC)]
EVENT = CalendarEvent("standup", "Планёрка", "Работа", None, False, None, None)


def calendar_days(calendar: FakeCalendar, accounts=None, snapshots=None, budget: float = BUDGET):
    """
    События по дням поверх подменённого календаря и хранилища в памяти
    """
    snapshots = snapshots or MemorySnapshots()
    moments = cycle(SYNCED)
    return CalendarDays(
        MemoryEngine(),
        lambda session: SimpleNamespace(calendar=snapshots),
        accounts or FixedAccounts(),
        calendar,
        budget,
        now=lambda: next(moments),
    )


@pytest.mark.anyio
async def test_calendar_day_is_fetched_once_and_then_read_from_store():
    """
    Первое открытие дня запрашивает календарь, повторные берут сохранённое
    """
    calendar = FakeCalendar([EVENT])
    days = calendar_days(calendar)
    first = await days.day(DAY, MOSCOW)
    again = await days.day(DAY, MOSCOW)
    assert first == again == CalendarDay(connected=True, events=[EVENT], synced_at=SYNCED[0])
    assert calendar.calls == [(ACCOUNT.user, DAY, "Europe/Moscow", False)]

    # Другой день и другой часовой пояс — отдельные запросы
    await days.day(DAY + timedelta(days=1), MOSCOW)
    await days.day(DAY, ZoneInfo("UTC"))
    assert len(calendar.calls) == 3


@pytest.mark.anyio
async def test_calendar_sync_refreshes_or_keeps_previous_events_on_failure():
    """
    Синк заново запрашивает календарь; при сбое остаются прошлые события и ошибка
    """
    snapshots = MemorySnapshots()
    calendar = FakeCalendar([EVENT])
    days = calendar_days(calendar, snapshots=snapshots)
    await days.day(DAY, MOSCOW)
    calendar.answer = []
    synced = await days.day(DAY, MOSCOW, fresh=True)
    assert synced == CalendarDay(connected=True, events=[], synced_at=SYNCED[1])
    assert calendar.calls[-1][-1] is True

    calendar.answer = [EVENT]
    calendar.error = "Apple не принял Apple ID или пароль приложения"
    failed = await days.day(DAY, MOSCOW, fresh=True)
    assert failed.error == calendar.error
    assert failed.events == [] and failed.synced_at == SYNCED[1]
    assert (await days.day(DAY, MOSCOW)).error is None


@pytest.mark.anyio
async def test_calendar_day_without_account_or_with_slow_icloud():
    """
    Без учётной записи календарь не подключён и не запрашивается, медленный iCloud — ошибка
    """
    calendar = FakeCalendar([EVENT])
    assert await calendar_days(calendar, FixedAccounts(None)).day(DAY, MOSCOW) == CalendarDay(
        connected=False
    )
    broken = await calendar_days(calendar, FixedAccounts(error=True)).day(DAY, MOSCOW)
    assert broken.connected and broken.error == "Хранилище учётных данных недоступно"
    assert calendar.calls == []

    snapshots = MemorySnapshots()
    slow = calendar_days(FakeCalendar(delay=1), snapshots=snapshots, budget=SHORT_BUDGET)
    assert (await slow.day(DAY, MOSCOW)).error == ERROR_CALENDAR_SLOW
    assert snapshots.saved == {}


@pytest.mark.anyio
async def test_slow_source_becomes_failure():
    """
    Медленный раздел попадает в сбои подсказок, а не задерживает ответ
    """
    result = await SuggestionService([SlowSource()], SHORT_BUDGET).collect()
    assert [(failure.source, failure.error) for failure in result.failures] == [
        ("publications", "Раздел не ответил вовремя")
    ]


class BrokenSource:
    """
    Источник подсказок, который не отвечает
    """

    name = "tracker"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Сообщить о недоступности
        """
        raise SourceUnavailableError("Трекер недоступен")


@pytest.mark.anyio
async def test_suggestions_treat_unexpected_answer_as_unavailable():
    """
    Ответ без списка позиций — сбой раздела, а не ошибка всех подсказок
    """
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={"oops": 1}))
    async with httpx.AsyncClient(transport=transport) as http:
        service = SuggestionService([HttpTracker(http, "http://tracker.test")], BUDGET)
        result = await service.collect()
    assert result.groups == []
    assert [failure.error for failure in result.failures] == ["Трекер прислал непонятный ответ"]


def broken_items(path: str):
    """
    Ответ, где у раздела с путём path позиции без обязательных полей, а у остальных — списки
    """

    def answer(request: httpx.Request) -> httpx.Response:
        """
        Испортить позиции одного раздела
        """
        if request.url.path == path:
            return httpx.Response(200, json={"items": [{"title": "Без вида и id"}]})
        return listing(request)

    return answer


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("path", "broken", "answered"),
    [
        ("/tracker/items", ("tracker", "Трекер"), "publications_in_progress"),
        ("/publications", ("publications", "Публикации"), "reading"),
    ],
)
async def test_malformed_items_of_one_source_keep_others(path, broken, answered):
    """
    Позиции без обязательных полей у Трекера или Публикаций — сбой этого раздела,
    подсказки другого раздела остаются
    """
    async with httpx.AsyncClient(transport=httpx.MockTransport(broken_items(path))) as http:
        service = SuggestionService(
            [HttpTracker(http, "http://tracker.test"), HttpPublications(http, "http://pub.test")],
            BUDGET,
        )
        result = await service.collect()
    source, title = broken
    assert [(f.source, f.error) for f in result.failures] == [
        (source, f"{title} прислал непонятный ответ")
    ]
    assert answered in {group.key for group in result.groups}


class MalformedSource:
    """
    Источник подсказок, который сам не разобрал ответ раздела
    """

    name = "care"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Упасть на разборе ответа
        """
        raise KeyError("title")


class StaticSource:
    """
    Источник подсказок с одной готовой группой
    """

    name = "tracker"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Вернуть группу с одним делом
        """
        item = Suggestion(title="Почитать", source=PlanSource.TRACKER, source_ref="t1")
        return [SuggestionGroup("static", "Готовое", [item])]


@pytest.mark.anyio
async def test_parse_error_of_source_becomes_failure():
    """
    Необработанная ошибка разбора ответа источника не роняет подсказки остальных
    """
    service = SuggestionService([MalformedSource(), StaticSource()], BUDGET)
    result = await service.collect()
    assert [(f.source, f.error) for f in result.failures] == [
        ("care", "Раздел прислал непонятный ответ")
    ]
    assert [group.key for group in result.groups] == ["static"]


def roadmap_task(id_: str, area: str, text: str, *, done: bool = False, kind: str = "plan"):
    """
    Запись командного центра в ответе GET /roadmap
    """
    return {"id_": id_, "kind": kind, "area": area, "text": text, "done": done}


ROADMAP_ANSWER = {
    "modified_at": None,
    "areas": [
        {"area": "general", "title": "Общее"},
        {"area": "notes", "title": "Заметки"},
        {"area": "telegram", "title": "Telegram"},
        {"area": "tracker", "title": "Трекер"},
    ],
    "tasks": [
        roadmap_task("r1", "notes", "Сделанное", done=True),
        roadmap_task("r2", "notes", "Важное с `кодом`"),
        roadmap_task("r3", "notes", "Следующее после важного"),
        roadmap_task("r4", "telegram", "Баг бота", kind="bug"),
        roadmap_task("r5", "telegram", "Длинный " + "текст " * 60),
        roadmap_task("r6", "tracker", "Всё сделано", done=True),
        roadmap_task("r7", "general", "Общий план после сервисов"),
    ],
}

ROADMAP_ANSWERS = {
    "/roadmap": ROADMAP_ANSWER,
    "/roadmap/open-plans": {
        "plans": [
            {
                "id_": "p1",
                "project_id": "site",
                "project": "Сайт",
                "area": "Дизайн",
                "text": "Нарисовать `макет`",
            }
        ]
    },
}


@pytest.mark.anyio
async def test_suggestions_from_roadmap():
    """
    Предложить все несделанные пункты планов в порядке сервисов командного центра; баги и
    сделанное не предлагаются, код без обратных кавычек, длинный текст укорочен до поля дела
    """
    seen: list[str] = []

    def answer(request: httpx.Request) -> httpx.Response:
        """
        Ответить записями командного центра и открытыми пунктами проектов
        """
        seen.append(request.url.path)
        return httpx.Response(200, json=ROADMAP_ANSWERS[request.url.path])

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        result = await SuggestionService(
            [source(http, "http://roadmap.test") for source in (HttpRoadmap, HttpProjects)], BUDGET
        ).collect()
    groups = {group.key: group for group in result.groups}
    assert seen == ["/roadmap", "/roadmap/open-plans"]
    assert list(groups) == ["roadmap_next", "project_plans"]
    (project_plan,) = groups["project_plans"].items
    assert project_plan.title == "Нарисовать макет"
    assert project_plan.hint == "Сайт · Дизайн"
    assert (project_plan.source, project_plan.source_ref) == ("roadmap", "site:p1")
    items = groups["roadmap_next"].items
    assert [item.source_ref for item in items] == ["r7", "r2", "r3", "r5"]
    general, important, _, long = items
    assert general.hint == "Общее"
    assert important.title == "Важное с кодом"
    assert important.hint == "Заметки" and important.source == "roadmap"
    assert len(long.title) == TITLE_LENGTH and long.title.endswith("…")
    assert long.hint == "Telegram"


@pytest.mark.anyio
async def test_projects_failure_keeps_command_center_suggestions():
    """
    Без ответа о проектах планы командного центра остаются в подсказках
    """

    def answer(request: httpx.Request) -> httpx.Response:
        """
        Ответить только записями командного центра
        """
        if request.url.path == "/roadmap":
            return httpx.Response(200, json=ROADMAP_ANSWER)
        return httpx.Response(500)

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        result = await SuggestionService(
            [source(http, "http://roadmap.test") for source in (HttpRoadmap, HttpProjects)], BUDGET
        ).collect()
    assert [group.key for group in result.groups] == ["roadmap_next"]
    assert [failure.source for failure in result.failures] == ["projects"]


@pytest.mark.anyio
async def test_roadmap_suggestions_treat_unexpected_answer_as_unavailable():
    """
    Ответ без записей считается недоступностью командного центра
    """
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={"oops": 1}))
    async with httpx.AsyncClient(transport=transport) as http:
        result = await SuggestionService(
            [HttpRoadmap(http, "http://roadmap.test")], BUDGET
        ).collect()
    assert result.groups == []
    assert [(f.source, f.error) for f in result.failures] == [
        ("roadmap", "Командный центр прислал непонятный ответ")
    ]


NOTES_ANSWER = {
    "notes": [
        {"id_": "n1", "kind": "idea", "title": "Снять видео про осьминога"},
        {"id_": "n2", "kind": "unknown", "title": "Длинная " + "мысль " * 60},
    ],
    "steps": [
        {"id_": "s1", "note_id": "g1", "text": "Купить кроссовки", "note_title": "Полумарафон"},
    ],
}


@pytest.mark.anyio
async def test_suggestions_from_notes():
    """
    Предложить отмеченные записи с их видом и шаги с названием цели; ссылка шага
    содержит запись и шаг, длинный текст укорочен до поля дела
    """
    seen: list[str] = []

    def answer(request: httpx.Request) -> httpx.Response:
        """
        Ответить отмеченным для плана дня
        """
        seen.append(request.url.path)
        return httpx.Response(200, json=NOTES_ANSWER)

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        result = await SuggestionService([HttpNotes(http, "http://notes.test")], BUDGET).collect()
    groups = {group.key: group for group in result.groups}
    assert seen == ["/notes/day-plan"]
    assert list(groups) == ["notes", "note_steps"]
    idea, long = groups["notes"].items
    assert (idea.title, idea.hint, idea.source_ref) == ("Снять видео про осьминога", "Идея", "n1")
    assert idea.source == "notes"
    assert long.hint is None and len(long.title) == TITLE_LENGTH and long.title.endswith("…")
    (step,) = groups["note_steps"].items
    assert (step.title, step.hint, step.source_ref) == ("Купить кроссовки", "Полумарафон", "g1:s1")


@pytest.mark.anyio
async def test_notes_suggestions_treat_unexpected_answer_as_unavailable():
    """
    Ответ без записей и шагов считается недоступностью раздела «Заметки»
    """
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={"notes": "x"}))
    async with httpx.AsyncClient(transport=transport) as http:
        result = await SuggestionService([HttpNotes(http, "http://notes.test")], BUDGET).collect()
    assert result.groups == []
    assert [(f.source, f.error) for f in result.failures] == [
        ("notes", "Заметки прислал непонятный ответ")
    ]


@pytest.mark.anyio
async def test_suggestions_from_recipes():
    """
    Предложить приготовить блюдо по рецепту; время готовки — в подсказке
    """
    seen: list[httpx.QueryParams] = []
    recipes = [
        {"id_": "c1", "title": "Овсянка", "cook_minutes": None},
        {"id_": "c2", "title": "Сырники", "cook_minutes": 25},
    ]

    def answer(request: httpx.Request) -> httpx.Response:
        """
        Ответить страницей рецептов
        """
        seen.append(request.url.params)
        return httpx.Response(200, json={"items": recipes, "next_cursor": None})

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        result = await SuggestionService([HttpCare(http, "http://care.test")], BUDGET).collect()
    (group,) = result.groups
    assert (group.key, group.title) == ("recipes", "Рецепты")
    assert seen[0]["sort_by"] == "title"
    assert [(item.title, item.hint, item.source_ref) for item in group.items] == [
        ("Приготовить «Овсянка»", None, "c1"),
        ("Приготовить «Сырники»", "25 мин", "c2"),
    ]
    assert group.items[0].source == "recipe"


@pytest.mark.anyio
async def test_recipe_suggestions_treat_unexpected_answer_as_unavailable():
    """
    Рецепт без названия считается непонятным ответом раздела
    """
    transport = httpx.MockTransport(
        lambda request: httpx.Response(200, json={"items": [{"id_": "c1"}]})
    )
    async with httpx.AsyncClient(transport=transport) as http:
        result = await SuggestionService([HttpCare(http, "http://care.test")], BUDGET).collect()
    assert [(f.source, f.error) for f in result.failures] == [
        ("care", "Здоровье и уход прислал непонятный ответ")
    ]


@pytest.mark.anyio
async def test_suggestions_keep_working_without_a_source():
    """
    Неответивший источник попадает в сбои, остальные подсказки остаются
    """
    async with httpx.AsyncClient(transport=httpx.MockTransport(listing)) as http:
        service = SuggestionService(
            [BrokenSource(), HttpPublications(http, "http://pub.test")], BUDGET
        )
        result = await service.collect()
    assert [failure.source for failure in result.failures] == ["tracker"]
    assert [group.key for group in result.groups] == [
        "publications_in_progress",
        "publication_drafts",
    ]


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Planner в тестовой базе
    """
    migrate_service("planner", "planner")


@pytest.fixture
async def client(migrated_postgres, monkeypatch):
    """
    Запустить Planner с реальной базой, без календаря и источников подсказок
    """
    from services.planner.main import app

    for name in (
        "APPLE_ID",
        "APPLE_APP_PASSWORD",
        "TRACKER_URL",
        "PUBLICATIONS_URL",
        "ROADMAP_URL",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CREDENTIALS_TOKEN", "")
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


async def day_titles(client, day: date) -> list[str]:
    """
    Названия дел дня
    """
    response = await client.get(f"/planner/days/{day}", params={"tz": "Europe/Moscow"})
    assert response.status_code == 200
    return [item["title"] for item in response.json()["items"]]


@pytest.mark.anyio
async def test_planner_api_items_and_routines(client):
    """
    Собрать день из своих дел и повторений; удалённое повторение не возвращается
    """
    today = date.today()
    day = today + timedelta(days=7)
    title = f"Генуборка {today.isoformat()}-{id(client)}"
    routine = await client.post(
        "/planner/routines",
        json={"title": title, "frequency": "weekly", "weekdays": [day.isoweekday()]},
    )
    assert routine.status_code == 201
    routine_id = routine.json()["id"]
    manual = await client.post(
        "/planner/items",
        json={"day": str(day), "title": "Созвон", "start_time": "09:00", "end_time": "09:30"},
    )
    item_id = manual.json()["id"]
    try:
        assert (await client.get(f"/planner/routines/{routine_id}")).json()["start_date"] == str(
            today
        )
        plan = (await client.get(f"/planner/days/{day}")).json()
        assert plan["calendar"] == {
            "connected": False,
            "error": None,
            "events": [],
            "synced_at": None,
        }
        titles = await day_titles(client, day)
        assert titles.count(title) == 1 and titles[0] == "Созвон"
        assert (await day_titles(client, day)).count(title) == 1

        done = await client.patch(f"/planner/items/{item_id}", json={"done": True})
        assert done.status_code == 200
        bad_time = await client.patch(f"/planner/items/{item_id}", json={"start_time": None})
        assert bad_time.status_code == 409

        occurrence = next(
            item
            for item in (await client.get(f"/planner/days/{day}")).json()["items"]
            if item["title"] == title
        )
        assert occurrence["source"] == "routine" and occurrence["routine_id"] == routine_id
        tomorrow = day + timedelta(days=1)
        moved = await client.patch(
            f"/planner/items/{occurrence['id_']}", json={"day": str(tomorrow)}
        )
        assert moved.status_code == 200
        assert title not in await day_titles(client, day)
        assert title in await day_titles(client, tomorrow)
        tomorrow_items = (await client.get(f"/planner/days/{tomorrow}")).json()["items"]
        positions = [item["position"] for item in tomorrow_items]
        assert len(positions) == len(set(positions))

        next_week = day + timedelta(days=7)
        assert title in await day_titles(client, next_week)
        next_occurrence = next(
            item
            for item in (await client.get(f"/planner/days/{next_week}")).json()["items"]
            if item["title"] == title
        )
        deleted = await client.delete(f"/planner/items/{next_occurrence['id_']}")
        assert deleted.status_code == 200
        assert title not in await day_titles(client, next_week)
        assert (await client.delete(f"/planner/items/{next_occurrence['id_']}")).status_code == 404

        renamed = await client.patch(f"/planner/routines/{routine_id}", json={"title": title + "!"})
        assert renamed.status_code == 200
        assert title + "!" in await day_titles(client, day + timedelta(days=14))
    finally:
        await client.delete(f"/planner/routines/{routine_id}")
        for offset in (0, 1):
            plan = (await client.get(f"/planner/days/{day + timedelta(days=offset)}")).json()
            for item in plan["items"]:
                if item["id_"] == item_id or item["title"].startswith(title):
                    await client.delete(f"/planner/items/{item['id_']}")
    assert (await client.get(f"/planner/routines/{routine_id}")).status_code == 404
    assert all(not t.startswith(title) for t in await day_titles(client, day + timedelta(days=21)))


@pytest.mark.anyio
async def test_planner_api_diary_reminder_once_per_day(client):
    """
    Поставить напоминание дневника один раз в день: повтор возвращает то же дело,
    а ручное дело с той же ссылкой и напоминание в другой день создаются отдельно
    """
    day = date.today() + timedelta(days=11)
    ref = str(uuid4())
    reminder = {
        "day": str(day),
        "title": "Заполнить «Крепатура»",
        "source": "diary",
        "source_ref": ref,
    }
    # Пункт планов проекта берётся в день как обычная подсказка
    from_roadmap = await client.post(
        "/planner/items", json={**reminder, "title": "Пункт планов", "source": "roadmap"}
    )
    assert from_roadmap.status_code == 201, from_roadmap.text
    await client.delete(f"/planner/items/{from_roadmap.json()['id']}")
    # Запись или шаг из заметок тоже берётся в день как подсказка
    from_notes = await client.post(
        "/planner/items",
        json={**reminder, "title": "Шаг цели", "source": "notes", "source_ref": f"{ref}:{ref}"},
    )
    assert from_notes.status_code == 201, from_notes.text
    await client.delete(f"/planner/items/{from_notes.json()['id']}")
    # Рецепт раздела «Здоровье и уход» ставится в день из подсказки или со страницы рецепта
    from_recipe = await client.post(
        "/planner/items",
        json={**reminder, "title": "Приготовить «Сырники»", "source": "recipe"},
    )
    assert from_recipe.status_code == 201, from_recipe.text
    await client.delete(f"/planner/items/{from_recipe.json()['id']}")
    first = await client.post("/planner/items", json=reminder)
    assert first.status_code == 201, first.text
    again = await client.post("/planner/items", json=reminder)
    manual = await client.post("/planner/items", json={**reminder, "source": "manual"})
    later = await client.post(
        "/planner/items", json={**reminder, "day": str(day + timedelta(days=1))}
    )
    # Два одновременных запроса не обходят проверку: дубль отсекает индекс в базе
    racing = {**reminder, "day": str(day + timedelta(days=2))}
    raced = await asyncio.gather(*(client.post("/planner/items", json=racing) for _ in range(2)))
    raced_ids = {response.json()["id"] for response in raced}
    created = [first.json()["id"], manual.json()["id"], later.json()["id"], *raced_ids]
    try:
        assert again.json()["id"] == first.json()["id"]
        assert (first.json()["created"], again.json()["created"]) == (True, False)
        assert manual.json()["created"] is True
        assert sorted(response.json()["created"] for response in raced) == [False, True]
        assert [response.status_code for response in raced] == [201, 201]
        assert len(raced_ids) == 1
        assert len(set(created)) == 4
        plan = (await client.get(f"/planner/days/{day}")).json()
        sources = [(item["source"], item["source_ref"]) for item in plan["items"]]
        assert sources.count(("diary", ref)) == 1
    finally:
        for item_id in created:
            await client.delete(f"/planner/items/{item_id}")


@pytest.mark.anyio
async def test_planner_api_templates(client):
    """
    Сохранить свою заготовку, найти её в списке и удалить
    """
    title = f"Позаниматься на пианино {id(client)}"
    bad = await client.post(
        "/planner/templates", json={"title": "x", "start_time": "10:00", "end_time": "09:00"}
    )
    assert bad.status_code == 422
    created = await client.post(
        "/planner/templates",
        json={"title": title, "start_time": "18:00", "end_time": "18:45", "notes": "гаммы"},
    )
    assert created.status_code == 201
    template_id = created.json()["id"]
    listed = (await client.get("/planner/templates")).json()
    assert {
        "id_": template_id,
        "title": title,
        "notes": "гаммы",
        "start_time": "18:00:00",
        "end_time": "18:45:00",
    } in listed
    assert (await client.delete(f"/planner/templates/{template_id}")).status_code == 200
    assert (await client.delete(f"/planner/templates/{template_id}")).status_code == 404


@pytest.mark.anyio
async def test_calendar_snapshots_round_trip_in_postgres(migrated_postgres):
    """
    Сохранить события дня, прочитать их с теми же полями и заменить повторным синком
    """
    from sqlalchemy import delete

    from services.common.db.config import database_url
    from services.common.db.engine import DatabaseEngine
    from services.planner.db.repository import CalendarSnapshotRepository
    from services.planner.models.plan import CalendarDaySnapshot

    engine = DatabaseEngine(database_url())
    account = f"me-{id(engine)}@icloud.test"
    moscow_start = datetime(2026, 12, 16, 10, 0, tzinfo=MOSCOW)
    events = [
        CalendarEvent("standup", "Планёрка", "Работа", "Зум", False, moscow_start, None),
        CalendarEvent("birthday", "ДР", None, None, True, None, None),
    ]
    try:
        async with engine.transaction() as session:
            repository = CalendarSnapshotRepository(session)
            assert await repository.get(account, DAY, "Europe/Moscow") is None
            await repository.save(
                account, DAY, "Europe/Moscow", CalendarSnapshot(events, SYNCED[0])
            )
        async with engine.transaction() as session:
            saved = await CalendarSnapshotRepository(session).get(account, DAY, "Europe/Moscow")
            assert saved == CalendarSnapshot(events, SYNCED[0])
            await CalendarSnapshotRepository(session).save(
                account, DAY, "Europe/Moscow", CalendarSnapshot([], SYNCED[1])
            )
        async with engine.transaction() as session:
            replaced = await CalendarSnapshotRepository(session).get(account, DAY, "Europe/Moscow")
            assert replaced == CalendarSnapshot([], SYNCED[1])
            await session.execute(
                delete(CalendarDaySnapshot).where(CalendarDaySnapshot.account == account)
            )
    finally:
        await engine.dispose()
