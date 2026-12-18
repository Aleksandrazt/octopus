"""
Адаптер календаря iCloud по протоколу CalDAV

Вход — Apple ID и пароль приложения из записи Credentials. Адреса календарей запоминаются на час,
чтобы день открывался одним запросом на календарь.
"""

import asyncio
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from http import HTTPStatus
from typing import Final
from urllib.parse import urljoin
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

import httpx

from services.planner.calendar.ics import day_bounds, day_events
from services.planner.contracts import Account, CalendarEvent, CalendarUnavailableError

DEFAULT_CALDAV_URL: Final = "https://caldav.icloud.com"
CALENDARS_TTL_SECONDS: Final = 3600
# Бюджет одного запроса к iCloud
CALDAV_HTTP_TIMEOUT: Final = 15
MULTI_STATUS: Final = 207
MAX_REDIRECTS: Final = 5
# Ответ PROPFIND или REPORT за один день больше этого не бывает: больший не читаем в память
MAX_RESPONSE_BYTES: Final = 10 * 1024 * 1024
# DTD с сущностями раздувает разбор XML; CalDAV их не использует
FORBIDDEN_XML: Final = ("<!DOCTYPE", "<!ENTITY")
DAV: Final = "DAV:"
CALDAV: Final = "urn:ietf:params:xml:ns:caldav"
NAMESPACES: Final = {"d": DAV, "c": CALDAV}
UTC_FORMAT: Final = "%Y%m%dT%H%M%SZ"
XML_HEADERS: Final = {"Content-Type": "application/xml; charset=utf-8"}

PRINCIPAL_QUERY: Final = (
    '<?xml version="1.0" encoding="utf-8"?>'
    '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>'
)
HOME_QUERY: Final = (
    '<?xml version="1.0" encoding="utf-8"?>'
    '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
    "<d:prop><c:calendar-home-set/></d:prop></d:propfind>"
)
CALENDARS_QUERY: Final = (
    '<?xml version="1.0" encoding="utf-8"?>'
    '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
    "<d:prop><d:resourcetype/><d:displayname/><c:supported-calendar-component-set/></d:prop>"
    "</d:propfind>"
)
EVENTS_QUERY: Final = (
    '<?xml version="1.0" encoding="utf-8"?>'
    '<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
    "<d:prop><c:calendar-data/></d:prop>"
    '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">'
    '<c:time-range start="{start}" end="{end}"/>'
    "</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"
)

ERROR_UNAVAILABLE: Final = "iCloud не отвечает, попробуй позже"
ERROR_AUTH: Final = "Apple не принял Apple ID или пароль приложения"
ERROR_FORMAT: Final = "iCloud прислал непонятный ответ"
ERROR_REDIRECT: Final = "iCloud перенаправил запрос на незнакомый адрес"
ERROR_FOREIGN: Final = "iCloud указал календарь на незнакомом адресе"
ERROR_TOO_LARGE: Final = "iCloud прислал слишком большой ответ"


@dataclass(frozen=True, slots=True)
class DavResponse:
    """
    Ответ WebDAV после переадресаций: адрес, код и прочитанное тело
    """

    url: str
    status: int
    content: bytes


@dataclass(frozen=True, slots=True)
class CalendarRef:
    """
    Адрес календаря и его название
    """

    url: str
    name: str | None


def utc_stamp(moment: datetime) -> str:
    """
    Время в формате CalDAV: UTC без разделителей
    """
    return moment.astimezone(UTC).strftime(UTC_FORMAT)


def event_order(event: CalendarEvent) -> tuple[bool, float]:
    """
    Порядок событий: сначала на весь день, потом по времени начала
    """
    return (not event.all_day, event.start.timestamp() if event.start else 0.0)


class CalDavCalendar:
    """
    Читает события дня из всех календарей учётной записи iCloud
    """

    def __init__(
        self,
        http: httpx.AsyncClient,
        base_url: str = DEFAULT_CALDAV_URL,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """
        Запомнить HTTP-клиент, адрес сервера и часы для кэша списка календарей
        """
        self._http = http
        self._base_url = base_url.rstrip("/") + "/"
        self._base = httpx.URL(self._base_url)
        # Домен из двух последних частей имени: caldav.icloud.com → icloud.com
        self._domain = ".".join(self._base.host.split(".")[-2:])
        self._clock = clock
        self._calendars_cache: dict[str, tuple[float, list[CalendarRef]]] = {}

    async def events(
        self, account: Account, day: date, zone: ZoneInfo, *, fresh: bool = False
    ) -> list[CalendarEvent]:
        """
        События дня из всех календарей, отсортированные по времени

        fresh заново находит календари: ручная синхронизация подхватывает новый календарь.
        """
        if fresh:
            self._calendars_cache.pop(account.user, None)
        calendars = await self._calendars(account)
        start, end = day_bounds(day, zone)
        try:
            documents = await asyncio.gather(
                *(self._documents(account, calendar.url, start, end) for calendar in calendars)
            )
        except CalendarUnavailableError:
            # Календарь могли удалить или переименовать: в следующий раз найдём заново
            self._calendars_cache.pop(account.user, None)
            raise
        events = [
            event
            for calendar, texts in zip(calendars, documents, strict=True)
            for event in day_events(texts, day, zone, calendar.name)
        ]
        return sorted(events, key=event_order)

    async def _calendars(self, account: Account) -> list[CalendarRef]:
        """
        Календари с событиями из кэша или с сервера
        """
        cached = self._calendars_cache.get(account.user)
        if cached is not None and cached[0] > self._clock():
            return cached[1]
        calendars = await self._discover(account)
        self._calendars_cache[account.user] = (self._clock() + CALENDARS_TTL_SECONDS, calendars)
        return calendars

    async def _discover(self, account: Account) -> list[CalendarRef]:
        """
        Найти учётную запись, каталог календарей и календари с событиями
        """
        principal = await self._href(
            account, self._base_url, PRINCIPAL_QUERY, "current-user-principal"
        )
        home = await self._href(account, principal, HOME_QUERY, "calendar-home-set")
        base, root = await self._request(account, "PROPFIND", home, CALENDARS_QUERY, depth="1")
        return [
            CalendarRef(
                urljoin(base, href), response.findtext(".//d:displayname", None, NAMESPACES)
            )
            for response in root.findall("d:response", NAMESPACES)
            if (href := response.findtext("d:href", None, NAMESPACES)) and holds_events(response)
        ]

    async def _href(self, account: Account, url: str, query: str, prop: str) -> str:
        """
        Полный адрес из свойства-ссылки ответа PROPFIND
        """
        base, root = await self._request(account, "PROPFIND", url, query, depth="0")
        href = root.findtext(f".//{{*}}{prop}/d:href", None, NAMESPACES)
        if not href:
            raise CalendarUnavailableError(ERROR_FORMAT)
        return urljoin(base, href.strip())

    async def _documents(
        self, account: Account, url: str, start: datetime, end: datetime
    ) -> list[str]:
        """
        Документы iCalendar событий календаря, пересекающих промежуток
        """
        query = EVENTS_QUERY.format(start=utc_stamp(start), end=utc_stamp(end))
        _, root = await self._request(account, "REPORT", url, query, depth="1")
        return [
            element.text
            for element in root.iter(f"{{{CALDAV}}}calendar-data")
            if element.text and element.text.strip()
        ]

    async def _follow(
        self, account: Account, method: str, url: str, body: str, depth: str
    ) -> DavResponse:
        """
        Отправить запрос и пройти переадресации, сохраняя метод и вход

        httpx снимает пароль при переадресации на другой хост, а iCloud переводит запросы
        на серверы pXX-caldav.icloud.com. Пароль уходит только на хосты домена из CALDAV_URL:
        это проверяется и для адресов из ответа сервера, и для переадресаций.
        """
        if not self._trusted(url):
            raise CalendarUnavailableError(ERROR_FOREIGN)
        for _ in range(MAX_REDIRECTS + 1):
            request = self._http.build_request(
                method, url, content=body.encode(), headers={**XML_HEADERS, "Depth": depth}
            )
            try:
                response = await self._http.send(
                    request,
                    auth=(account.user, account.password),
                    follow_redirects=False,
                    stream=True,
                )
                try:
                    if not response.is_redirect:
                        content = await read_limited(response)
                        return DavResponse(str(response.url), response.status_code, content)
                finally:
                    await response.aclose()
            except httpx.RequestError:
                # Текст ошибки httpx содержит адрес, причину в сообщение не переносим
                raise CalendarUnavailableError(ERROR_UNAVAILABLE) from None
            url = urljoin(str(response.url), response.headers["location"])
            if not self._trusted(url):
                raise CalendarUnavailableError(ERROR_REDIRECT)
        raise CalendarUnavailableError(ERROR_REDIRECT)

    def _trusted(self, url: str) -> bool:
        """
        Адрес на том же протоколе и в домене сервера CalDAV, например p42-caldav.icloud.com
        """
        target = httpx.URL(url)
        return target.scheme == self._base.scheme and (
            target.host == self._domain or target.host.endswith(f".{self._domain}")
        )

    async def _request(
        self, account: Account, method: str, url: str, body: str, *, depth: str
    ) -> tuple[str, ElementTree.Element]:
        """
        Запрос WebDAV; вернуть адрес ответа после переадресаций и разобранный XML
        """
        response = await self._follow(account, method, url, body, depth)
        if response.status in (HTTPStatus.UNAUTHORIZED, HTTPStatus.FORBIDDEN):
            raise CalendarUnavailableError(ERROR_AUTH)
        if response.status != MULTI_STATUS:
            raise CalendarUnavailableError(f"iCloud ответил статусом {response.status}")
        return response.url, parse_xml(response.content)


async def read_limited(response: httpx.Response) -> bytes:
    """
    Прочитать тело ответа, не больше MAX_RESPONSE_BYTES

    Raises:
        CalendarUnavailableError: тело больше допустимого
    """
    declared = response.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_RESPONSE_BYTES:
        raise CalendarUnavailableError(ERROR_TOO_LARGE)
    content = bytearray()
    async for chunk in response.aiter_bytes():
        content += chunk
        if len(content) > MAX_RESPONSE_BYTES:
            raise CalendarUnavailableError(ERROR_TOO_LARGE)
    return bytes(content)


def parse_xml(content: bytes) -> ElementTree.Element:
    """
    Разобрать XML ответа без DTD и сущностей

    Тело разбирается как UTF-8 строка: так объявленная в документе кодировка не спрячет
    DOCTYPE от проверки. defusedxml в зависимостях нет, поэтому DTD отклоняется до разбора.
    """
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise CalendarUnavailableError(ERROR_FORMAT) from None
    if any(marker in text for marker in FORBIDDEN_XML):
        raise CalendarUnavailableError(ERROR_FORMAT)
    try:
        return ElementTree.fromstring(text)
    except ElementTree.ParseError:
        raise CalendarUnavailableError(ERROR_FORMAT) from None


def holds_events(response: ElementTree.Element) -> bool:
    """
    Ресурс — календарь, в котором можно хранить события, а не только напоминания
    """
    if response.find(".//d:resourcetype/c:calendar", NAMESPACES) is None:
        return False
    components = response.findall(".//c:supported-calendar-component-set/c:comp", NAMESPACES)
    return not components or any(item.get("name") == "VEVENT" for item in components)
