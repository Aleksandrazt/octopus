"""
Трекер в боте: что сейчас, карточка позиции, прогресс, цитаты, кадры, файлы и аудиокниги
"""

from collections.abc import Mapping, Sequence
from typing import Any, Final, override

from services.telegram.audiobook_views import (
    AUDIO_KIND,
    GO_ON,
    audio_files,
    bookmark_rows,
    chapter_from,
    chapter_label,
    chapters_reply,
)
from services.telegram.callbacks import Action, Callback, CallbackError, unpack_id
from services.telegram.contracts import Button, FileTooLargeError, Reply, Tracker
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
LAST_CHAPTER: Final = "Это был последний файл книги"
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
        Список, карточка, прогресс, цитаты, кадры, файлы и главы позиции
        """
        return {
            Action.TRACKER: ButtonRoute("что сейчас", self._show_list),
            Action.ITEM: ButtonRoute("карточка трекера", self._show_item),
            Action.PROGRESS: ButtonRoute("прогресс", self._set_progress),
            Action.QUOTES: ButtonRoute("цитаты", self._send_quotes),
            Action.FRAMES: ButtonRoute("кадры", self._send_frames),
            Action.MEDIA: ButtonRoute("файл", self._send_media),
            Action.CHAPTERS: ButtonRoute("главы", self._show_chapters),
            Action.LISTEN: ButtonRoute("слушать", self._listen),
            Action.HEARD: ButtonRoute("дослушала", self._mark_listened),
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
        item = await self._tracker().item(unpack_id(callback.arg(0)))
        media = find_media(item, unpack_id(callback.arg(1))) if item is not None else None
        if item is None or media is None:
            return FILE_GONE
        await self._deliver(request, item, media)
        return None

    async def _show_chapters(self, request: Request, callback: Callback) -> str | None:
        """
        Открыть список глав: страницу из кнопки или ту, на которой остановилась
        """
        page = callback.args[1] if len(callback.args) > 1 else None
        if page is not None and not page.isdecimal():
            raise CallbackError("Неверная страница")
        item = await self._tracker().item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        reply = chapters_reply(item, None if page is None else int(page))
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)
        return None

    async def _listen(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать главу начиная с выбранного файла
        """
        item = await self._tracker().item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        return await self._send_chapter(request, item, unpack_id(callback.arg(1)))

    async def _mark_listened(self, request: Request, callback: Callback) -> str | None:
        """
        Поставить закладку на файл и, если просили, прислать следующую главу

        Следующая глава считается от нажатого файла, а не от прежней закладки, поэтому
        повторное нажатие пришлёт её же, а не проскочит дальше.
        """
        tracker = self._tracker()
        media_id, go_on = unpack_id(callback.arg(1)), callback.arg(2) == GO_ON
        if not await tracker.mark_listened(media_id):
            return FILE_GONE
        item = await tracker.item(unpack_id(callback.arg(0)))
        media = find_media(item, media_id) if item is not None else None
        if item is None or media is None:
            return FILE_GONE
        if not go_on:
            return f"Закладка: {chapter_label(media)}"
        following = item.get("next_listen_id")
        return await self._send_chapter(request, item, following) if following else LAST_CHAPTER

    async def _send_chapter(self, request: Request, item: TrackerItem, media_id: str) -> str | None:
        """
        Прислать файлы главы по порядку: Telegram сам играет их один за другим
        """
        files = chapter_from(audio_files(item), media_id)
        if not files:
            return FILE_GONE
        for media in files:
            await self._deliver(
                request, item, media, bookmark_rows(item, media, last=media is files[-1])
            )
        return None

    async def _deliver(
        self,
        request: Request,
        item: TrackerItem,
        media: Mapping[str, Any],
        buttons: Sequence[Sequence[Button]] = (),
    ) -> None:
        """
        Отправить файл с кнопками, а слишком большой — ссылкой с теми же кнопками
        """
        messenger = self._context.messenger
        caption = f"{bold(item['title'])}\n{html(media_label(media))}"
        try:
            upload = await media_upload(self._tracker(), item, media, caption, buttons)
        except FileTooLargeError:
            reply = self._watch(request, item, media, buttons)
            await messenger.send(request.token, request.chat_id, reply)
            return
        await messenger.send_file(request.token, request.chat_id, upload)

    def _watch(
        self,
        request: Request,
        item: TrackerItem,
        media: Mapping[str, Any],
        buttons: Sequence[Sequence[Button]],
    ) -> Reply:
        """
        Ссылка на просмотр большого файла; без настройки — объяснение, что настроить
        """
        links = self._context.links
        if links is None or not request.watch_url:
            raise FileTooLargeError(WATCH_NOT_CONFIGURED)
        label = media_label(media)
        audio = media.get("kind") == AUDIO_KIND
        link = links.issue(
            request.watch_url,
            str(media["id_"]),
            f"{item['title']} · {label}",
            media.get("kind") == VIDEO_KIND and media.get("playback") == READY_PLAYBACK,
            audio,
        )
        self._context.journal.record(
            EventKind.SHARED, f"Ссылка на просмотр: {item['title']} · {label}"
        )
        return watch_reply(item, label, link, self._context.zone, audio, buttons)

    def _tracker(self) -> Tracker:
        """
        Трекер или понятный отказ
        """
        return require(self._context.sections.tracker, SectionKey.TRACKER)
