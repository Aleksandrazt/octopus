"""
Сервис бота Telegram
"""

import asyncio
import contextlib
from collections.abc import AsyncGenerator, Callable, Mapping
from contextlib import AsyncExitStack, asynccontextmanager
from functools import partial
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request

from services.common.constant.enums import Service
from services.common.errors import (
    IntegrationError,
    IntegrationStatuses,
    integration_error_handler,
)
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.secrets import credentials_or_env
from services.telegram.access import CredentialsBotSettings
from services.telegram.bot import BotService, today_in
from services.telegram.care_client import HttpCare
from services.telegram.config import TelegramConfig
from services.telegram.contracts import (
    BotNotConfiguredError,
    FileTooLargeError,
    Messenger,
    SectionUnavailableError,
)
from services.telegram.destinations import destinations
from services.telegram.diary_client import HttpDiary
from services.telegram.journal import BotJournal
from services.telegram.moodboards_client import HttpMoodboards
from services.telegram.museum_client import HttpMuseum
from services.telegram.notes_client import HttpNotes
from services.telegram.planner_client import HttpPlanner
from services.telegram.poller import BotPoller
from services.telegram.publications_client import HttpPublications
from services.telegram.roadmap_client import HttpRoadmap
from services.telegram.schema import (
    BotStatus,
    Delivered,
    JournalQuery,
    ReadJournalEntry,
    SendMessage,
    ShareDay,
    SwitchBot,
)
from services.telegram.sections import SectionKey, Sections
from services.telegram.service import ShareService
from services.telegram.switch import BotSwitch
from services.telegram.telegram_client import TelegramBotApi
from services.telegram.tracker_client import HttpTracker
from services.telegram.watch_links import WatchLinks, WatchTokens
from services.telegram.wishlist_client import HttpWishlist

SECTIONS_HTTP_TIMEOUT: Final = 15
CREDENTIALS_HTTP_TIMEOUT: Final = 10
ITEM_NOT_FOUND: Final = "Позиция не найдена"

type SectionClientFactory = Callable[[httpx.AsyncClient, str], object]

# Клиенты разделов: переменная адреса и класс клиента; без адреса раздел не подключается
SECTION_CLIENTS: Final[Mapping[SectionKey, tuple[str, SectionClientFactory]]] = {
    SectionKey.PLANNER: ("PLANNER_URL", HttpPlanner),
    SectionKey.TRACKER: ("TRACKER_URL", HttpTracker),
    SectionKey.NOTES: ("NOTES_URL", HttpNotes),
    SectionKey.WISHLIST: ("WISHLIST_URL", HttpWishlist),
    SectionKey.DIARY: ("DIARY_URL", HttpDiary),
    SectionKey.ROADMAP: ("ROADMAP_URL", HttpRoadmap),
    SectionKey.MUSEUM: ("MUSEUM_URL", HttpMuseum),
    SectionKey.CARE: ("CARE_URL", HttpCare),
    SectionKey.PUBLICATIONS: ("PUBLICATIONS_URL", HttpPublications),
    SectionKey.MOODBOARDS: ("MOODBOARDS_URL", HttpMoodboards),
    SectionKey.WORKOUT: ("DIARY_URL", HttpDiary),
}


def connect_sections(http: httpx.AsyncClient, urls: Mapping[SectionKey, str]) -> Sections:
    """
    Клиенты разделов, у которых настроен адрес
    """
    clients = {
        key.value: factory(http, urls[key])
        for key, (_, factory) in SECTION_CLIENTS.items()
        if urls.get(key)
    }
    return Sections(**clients)


def bot_settings(client: httpx.AsyncClient, config: TelegramConfig) -> CredentialsBotSettings:
    """
    Настройки бота: записи Credentials, а без них или без связи — переменные окружения
    """
    secrets = credentials_or_env(
        client, config.credentials_url, config.credentials_token, config.bot_environment()
    )
    return CredentialsBotSettings(secrets, config.token_key, config.users_key, config.watch_url_key)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать бота, запустить опрос Telegram и остановить его вместе с сервисом
    """
    variables = {key: variable for key, (variable, _) in SECTION_CLIENTS.items()}
    config = TelegramConfig.from_env(variables)
    zone = ZoneInfo(config.time_zone)
    async with AsyncExitStack() as stack:
        credentials_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=CREDENTIALS_HTTP_TIMEOUT)
        )
        telegram_http = await stack.enter_async_context(httpx.AsyncClient())
        sections_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=SECTIONS_HTTP_TIMEOUT)
        )
        settings = bot_settings(credentials_http, config)
        api = TelegramBotApi(telegram_http, config.api_url, config.poll_seconds)
        sections = connect_sections(sections_http, config.section_urls)
        journal = BotJournal()
        links = (
            WatchLinks(WatchTokens(config.watch_link_key.encode()))
            if config.watch_link_key
            else None
        )
        bot = build_bot(api, sections, zone, journal, links)
        switch = BotSwitch(config.state_dir)
        poller = BotPoller(settings, api, bot, journal=journal, switch=switch)
        app.state.switch = switch
        app.state.poller = poller
        app.state.journal = journal
        app.state.share_service = ShareService(
            settings, api, sections.planner, sections.tracker, journal
        )
        app.state.time_zone = zone
        task = asyncio.create_task(poller.run(), name="telegram-poller")
        app.state.poller_task = task
        try:
            yield
        finally:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


def build_bot(
    messenger: Messenger,
    sections: Sections,
    zone: ZoneInfo,
    journal: BotJournal,
    links: WatchLinks | None,
) -> BotService:
    """
    Бот со всеми подключёнными разделами: и для экранов меню, и для быстрой записи
    """
    return BotService(
        messenger,
        sections,
        zone,
        journal=journal,
        links=links,
        destinations=destinations(sections, partial(today_in, zone), zone.key),
    )


def poller_alive(request: Request) -> bool:
    """
    Опрос Telegram работает: задача не упала
    """
    task: asyncio.Task[None] | None = getattr(request.app.state, "poller_task", None)
    return task is not None and not task.done()


def get_share_service(request: Request) -> ShareService:
    """
    Отправка в бота, собранная при запуске
    """
    return request.app.state.share_service


ShareDependency = Annotated[ShareService, Depends(get_share_service)]

router = APIRouter(prefix="/telegram", tags=["Telegram"])


@router.get("/status")
async def status(request: Request) -> BotStatus:
    """
    Включён и настроен ли бот, как его зовут и когда он последний раз получил ответ Telegram
    """
    return bot_status(request)


@router.put("/polling")
async def switch_bot(record: SwitchBot, request: Request) -> BotStatus:
    """
    Включить или выключить приём сообщений ботом на этом компьютере

    Отправка из приложения работает и у выключенного бота.
    """
    request.app.state.switch.turn(record.enabled)
    return bot_status(request)


def bot_status(request: Request) -> BotStatus:
    """
    Состояние бота; у выключенного прежняя ошибка опроса уже ни о чём не говорит
    """
    state = request.app.state.poller.state
    enabled = request.app.state.switch.enabled
    return BotStatus(
        enabled=enabled,
        configured=state.configured,
        username=state.username,
        polled_at=state.polled_at,
        error=state.error if enabled else None,
    )


@router.get("/journal")
async def journal(
    query: Annotated[JournalQuery, Query()], request: Request
) -> list[ReadJournalEntry]:
    """
    Последние события бота, сначала новые; журнал хранится в памяти до перезапуска
    """
    entries = request.app.state.journal.latest(query.limit)
    return [ReadJournalEntry.model_validate(entry) for entry in entries]


@router.post("/messages")
async def send_message(record: SendMessage, service: ShareDependency) -> Delivered:
    """
    Отправить текст в бота: для уведомлений других сервисов и заметок из приложения
    """
    return Delivered(recipients=await service.send_text(record.text))


@router.post("/share/day")
async def share_day(record: ShareDay, request: Request, service: ShareDependency) -> Delivered:
    """
    Отправить план дня с кнопками отметки дел
    """
    zone = ZoneInfo(record.tz) if record.tz else request.app.state.time_zone
    return Delivered(recipients=await service.share_day(record.day, zone))


@router.post("/share/tracker-items/{item_id}")
async def share_tracker_item(item_id: UUID, service: ShareDependency) -> Delivered:
    """
    Отправить карточку позиции трекера с кадрами и кнопками файлов
    """
    recipients = await service.share_tracker_item(str(item_id))
    if recipients is None:
        raise HTTPException(HTTPStatus.NOT_FOUND, ITEM_NOT_FOUND)
    return Delivered(recipients=recipients)


ERROR_STATUSES: Final[IntegrationStatuses] = {
    BotNotConfiguredError: HTTPStatus.CONFLICT,
    SectionUnavailableError: HTTPStatus.BAD_GATEWAY,
    FileTooLargeError: HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
}

app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrationError, integration_error_handler(ERROR_STATUSES))
install_monitoring(app, Service.TELEGRAM)
app.include_router(health_router(Service.TELEGRAM, poller_alive))
app.include_router(router)
