"""
Трекер в боте: что сейчас, карточка позиции, прогресс, цитаты, кадры и файлы
"""

from collections.abc import Mapping, Sequence
from typing import Any, Final, override

from services.telegram.callbacks import Action, Callback, CallbackError, unpack_id
from services.telegram.contracts import FileTooLargeError, Reply, Tracker
from services.telegram.journal import EventKind
from services.telegram.media import (
    READY_PLAYBACK,
    VIDEO_KIND,
    find_media,
    item_photos,
    media_upload,
)
from services.telegram.models import TrackerItem
from services.telegram.plugins.base import (
    ButtonRoute,
    CommandRoute,
    MenuEntry,
    Request,
    SectionPlugin,
    section_plugin,
)
from services.telegram.sections import SectionKey, require
from services.telegram.text import bold, html
from services.telegram.views import item_reply, media_label, quotes_reply, watch_reply

ITEM_GONE: Final = "Позиции больше нет в трекере"
FILE_GONE: Final = "Файла больше нет"
NO_FRAMES: Final = "Кадров нет"
WATCH_NOT_CONFIGURED: Final = (
    "Файл больше 50 МБ. Чтобы смотреть такие по ссылке, укажи адрес просмотра"
    " в записи telegram.watch_url"
)


@section_plugin
class TrackerPlugin(SectionPlugin):
    """
    Что сейчас читаю, смотрю и играю, и карточки позиций
    """

    key = SectionKey.TRACKER
    menu = MenuEntry("🎬 Трекер", "tracker", 20)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Что сейчас в трекере
        """
        return (CommandRoute("tracker", "Трекер: что сейчас и добавить новое", 30, self._now),)

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Список, карточка, прогресс, цитаты, кадры и файлы позиции
        """
        return {
            Action.TRACKER: ButtonRoute("что сейчас", self._show_list),
            Action.ITEM: ButtonRoute("карточка трекера", self._show_item),
            Action.PROGRESS: ButtonRoute("прогресс", self._set_progress),
            Action.QUOTES: ButtonRoute("цитаты", self._send_quotes),
            Action.FRAMES: ButtonRoute("кадры", self._send_frames),
            Action.MEDIA: ButtonRoute("файл", self._send_media),
        }

    async def _now(self, request: Request, argument: str) -> Reply:
        """
        Что сейчас читаю, смотрю и играю, и кнопки добавления новых позиций
        """
        return await self._context.screens.tracker()

    async def _show_list(self, request: Request, callback: Callback) -> None:
        """
        Вернуться к списку «что сейчас»
        """
        reply = await self._context.screens.tracker()
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)

    async def _show_item(self, request: Request, callback: Callback) -> str | None:
        """
        Открыть карточку позиции в том же сообщении
        """
        item = await self._tracker().item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        await self._context.messenger.edit(request.token, request.incoming.chat, item_reply(item))
        return None

    async def _set_progress(self, request: Request, callback: Callback) -> str | None:
        """
        Записать следующую серию или страницу и обновить карточку
        """
        tracker = self._tracker()
        item_id, progress = unpack_id(callback.arg(0)), callback.arg(1)
        if not progress.isdecimal():
            raise CallbackError("Неверный прогресс")
        if not await tracker.set_progress(item_id, int(progress)):
            return ITEM_GONE
        await self._show_item(request, Callback(Action.ITEM, callback.args[:1]))
        return f"Записано: {progress}"

    async def _send_quotes(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать цитаты позиции отдельным сообщением
        """
        item = await self._tracker().item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        await self._context.messenger.send(request.token, request.chat_id, quotes_reply(item))
        return None

    async def _send_frames(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать кадры позиции альбомом
        """
        tracker = self._tracker()
        item = await tracker.item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        if not (photos := await item_photos(tracker, item)):
            return NO_FRAMES
        await self._context.messenger.send_photos(request.token, request.chat_id, photos)
        return None

    async def _send_media(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать файл позиции до 50 МБ, а больший — ссылкой на просмотр с компьютера
        """
        tracker = self._tracker()
        messenger = self._context.messenger
        item = await tracker.item(unpack_id(callback.arg(0)))
        media = find_media(item, unpack_id(callback.arg(1))) if item is not None else None
        if item is None or media is None:
            return FILE_GONE
        caption = f"{bold(item['title'])}\n{html(media_label(media))}"
        try:
            upload = await media_upload(tracker, media, caption)
        except FileTooLargeError:
            await messenger.send(request.token, request.chat_id, self._watch(request, item, media))
            return None
        await messenger.send_file(request.token, request.chat_id, upload)
        return None

    def _watch(self, request: Request, item: TrackerItem, media: Mapping[str, Any]) -> Reply:
        """
        Ссылка на просмотр большого файла; без настройки — объяснение, что настроить
        """
        links = self._context.links
        if links is None or not request.watch_url:
            raise FileTooLargeError(WATCH_NOT_CONFIGURED)
        label = media_label(media)
        link = links.issue(
            request.watch_url,
            str(media["id_"]),
            f"{item['title']} · {label}",
            media.get("kind") == VIDEO_KIND and media.get("playback") == READY_PLAYBACK,
        )
        self._context.journal.record(
            EventKind.SHARED, f"Ссылка на просмотр: {item['title']} · {label}"
        )
        return watch_reply(item, label, link, self._context.zone)

    def _tracker(self) -> Tracker:
        """
        Трекер или понятный отказ
        """
        return require(self._context.sections.tracker, SectionKey.TRACKER)
