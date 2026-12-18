"""
Сервис бота Telegram
"""

import asyncio
import contextlib
from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request

from services.common.constant.enums import Service
from services.common.errors import IntegrationError, integration_error_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.secrets import CredentialsSecrets
from services.telegram.access import CredentialsBotSettings
from services.telegram.bot import BotService, today_in
from services.telegram.care_client import HttpCare
from services.telegram.config import TelegramConfig
from services.telegram.contracts import Messenger
from services.telegram.destinations import Sections, destinations
from services.telegram.diary_client import HttpDiary
from services.telegram.journal import BotJournal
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
)
from services.telegram.service import ShareService
from services.telegram.telegram_client import TelegramBotApi
from services.telegram.tracker_client import HttpTracker
from services.telegram.watch_links import WatchLinks, WatchTokens
from services.telegram.wishlist_client import HttpWishlist

SECTIONS_HTTP_TIMEOUT: Final = 15
CREDENTIALS_HTTP_TIMEOUT: Final = 10
ITEM_NOT_FOUND: Final = "Позиция не найдена"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать бота, запустить опрос Telegram и остановить его вместе с сервисом
    """
    config = TelegramConfig.from_env()
    zone = ZoneInfo(config.time_zone)
    async with AsyncExitStack() as stack:
        credentials_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=CREDENTIALS_HTTP_TIMEOUT)
        )
        telegram_http = await stack.enter_async_context(httpx.AsyncClient())
        sections_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=SECTIONS_HTTP_TIMEOUT)
        )
        settings = CredentialsBotSettings(
            CredentialsSecrets(credentials_http, config.credentials_url, config.credentials_token),
            config.token_key,
            config.users_key,
            config.watch_url_key,
        )
        api = TelegramBotApi(telegram_http, config.api_url, config.poll_seconds)
        planner = HttpPlanner(sections_http, config.planner_url) if config.planner_url else None
        tracker = HttpTracker(sections_http, config.tracker_url) if config.tracker_url else None
        notes = HttpNotes(sections_http, config.notes_url) if config.notes_url else None
        sections = Sections(
            tracker=tracker,
            notes=notes,
            wishlist=HttpWishlist(sections_http, config.wishlist_url)
            if config.wishlist_url
            else None,
            diary=HttpDiary(sections_http, config.diary_url) if config.diary_url else None,
            planner=planner,
            roadmap=HttpRoadmap(sections_http, config.roadmap_url) if config.roadmap_url else None,
            museum=HttpMuseum(sections_http, config.museum_url) if config.museum_url else None,
            care=HttpCare(sections_http, config.care_url) if config.care_url else None,
            publications=HttpPublications(sections_http, config.publications_url)
            if config.publications_url
            else None,
        )
        journal = BotJournal()
        links = (
            WatchLinks(WatchTokens(config.watch_link_key.encode()))
            if config.watch_link_key
            else None
        )
        bot = build_bot(api, sections, zone, journal, links)
        poller = BotPoller(settings, api, bot, journal=journal)
        app.state.poller = poller
        app.state.journal = journal
        app.state.share_service = ShareService(settings, api, planner, tracker, journal)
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
        sections.planner,
        sections.tracker,
        zone,
        journal=journal,
        links=links,
        notes=sections.notes,
        destinations=destinations(sections, lambda: today_in(zone), zone.key),
        wishlist=sections.wishlist,
        diary=sections.diary,
        workout=sections.diary,
        roadmap=sections.roadmap,
        museum=sections.museum,
        care=sections.care,
        publications=sections.publications,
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
    Настроен ли бот, как его зовут и когда он последний раз получил ответ Telegram
    """
    state = request.app.state.poller.state
    return BotStatus(
        configured=state.configured,
        username=state.username,
        polled_at=state.polled_at,
        error=state.error,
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


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrationError, integration_error_response)
install_monitoring(app, Service.TELEGRAM)
app.include_router(health_router(Service.TELEGRAM, poller_alive))
app.include_router(router)
