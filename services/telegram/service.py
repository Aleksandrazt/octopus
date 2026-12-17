"""
Отправка в бота из приложения: текст, план дня и карточка позиции трекера
"""

from collections.abc import Awaitable, Callable
from datetime import date
from functools import partial
from typing import Final
from zoneinfo import ZoneInfo

from services.common.errors import IntegrationError
from services.telegram.contracts import (
    BotNotConfiguredError,
    BotSettings,
    BotSettingsSource,
    Journal,
    Messenger,
    Planner,
    Reply,
    SectionUnavailableError,
    Tracker,
)
from services.telegram.journal import BotJournal, EventKind
from services.telegram.media import item_photos
from services.telegram.text import html, short
from services.telegram.views import day_reply, item_reply

NOT_CONFIGURED: Final = (
    "Бот Telegram не настроен: добавь токен бота и id пользователя в учётные данные"
)
# Сколько символов отправленного текста видно в журнале
PREVIEW_LIMIT: Final = 80
# С карточкой из приложения приходят первые кадры, остальные — кнопкой «Кадры»
SHARED_PHOTOS_LIMIT: Final = 10


class ShareService:
    """
    Шлёт данные разделов всем допущенным пользователям бота

    Сообщения с кнопками работают так же, как ответы на команды: нажатие обрабатывает
    тот же бот.
    """

    def __init__(
        self,
        settings: BotSettingsSource,
        messenger: Messenger,
        planner: Planner | None,
        tracker: Tracker | None,
        journal: Journal | None = None,
    ) -> None:
        """
        Запомнить источник настроек, отправку, разделы и журнал
        """
        self._journal = journal or BotJournal()
        self._settings = settings
        self._messenger = messenger
        self._planner = planner
        self._tracker = tracker

    async def send_text(self, text: str) -> int:
        """
        Отправить текст как есть; возвращает число получателей
        """
        reply = Reply(html(text))
        deliver = partial(self._send, reply=reply)
        return await self._each(deliver, f"Сообщение: {short(text, PREVIEW_LIMIT)}")

    async def share_day(self, day: date, zone: ZoneInfo) -> int:
        """
        Отправить план дня с кнопками отметки дел
        """
        if self._planner is None:
            raise SectionUnavailableError("План дня не подключён к боту")
        reply = day_reply(await self._planner.day(day, zone.key), day, zone)
        return await self._each(partial(self._send, reply=reply), f"План дня на {day:%d.%m.%Y}")

    async def share_tracker_item(self, item_id: str) -> int | None:
        """
        Отправить карточку позиции и её первые кадры; None, если позиции нет
        """
        if self._tracker is None:
            raise SectionUnavailableError("Трекер не подключён к боту")
        item = await self._tracker.item(item_id)
        if item is None:
            return None
        photos = await item_photos(self._tracker, item, SHARED_PHOTOS_LIMIT)
        reply = item_reply(item, navigation=False)

        async def deliver(settings: BotSettings, chat: int) -> None:
            """
            Сначала кадры, затем карточка с кнопками, чтобы кнопки были внизу чата
            """
            if photos:
                await self._messenger.send_photos(settings.token, chat, photos)
            await self._send(settings, chat, reply=reply)

        return await self._each(deliver, f"Карточка трекера «{item['title']}»")

    async def _send(self, settings: BotSettings, chat: int, *, reply: Reply) -> None:
        """
        Отправить сообщение в личный чат
        """
        await self._messenger.send(settings.token, chat, reply)

    async def _each(self, deliver: Callable[[BotSettings, int], Awaitable[None]], what: str) -> int:
        """
        Доставить каждому допущенному пользователю; личный чат совпадает с id пользователя
        """
        settings = await self._settings.load()
        if settings is None:
            raise BotNotConfiguredError(NOT_CONFIGURED)
        try:
            for user_id in sorted(settings.allowed_users):
                await deliver(settings, user_id)
        except IntegrationError as error:
            self._journal.record(EventKind.ERROR, f"Из приложения не ушло: {what}. {error}")
            raise
        self._journal.record(EventKind.SHARED, f"Из приложения: {what}")
        return len(settings.allowed_users)
