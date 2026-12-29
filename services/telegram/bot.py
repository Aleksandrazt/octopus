"""
Ответы бота на команды и кнопки допущенного пользователя
"""

import logging
from collections.abc import Awaitable, Callable, Iterable, Mapping
from datetime import date, datetime
from functools import partial
from typing import Final
from zoneinfo import ZoneInfo

from services.common.errors import IntegrationError
from services.telegram.access import allows
from services.telegram.albums import MediaInput
from services.telegram.callbacks import (
    Action,
    Callback,
    CallbackError,
    unpack_id,
    unpack_place,
)
from services.telegram.capture import Destination, route
from services.telegram.capture_views import choose_reply, places_reply, saved_reply
from services.telegram.contracts import (
    BotSettings,
    DestinationHandler,
    Incoming,
    Journal,
    Messenger,
    Notes,
    Reply,
    TelegramError,
    WatchLinkIssuer,
)
from services.telegram.destinations import joined
from services.telegram.inputs import InputFlow
from services.telegram.journal import BotJournal, EventKind
from services.telegram.moodboard_views import unpack_folder
from services.telegram.notes_views import hashtags, note_reply
from services.telegram.pending import PendingInputs, Target
from services.telegram.plugins import PLUGINS
from services.telegram.plugins.base import (
    BotContext,
    ButtonRoute,
    CommandHandler,
    CommandRoute,
    Request,
    SectionPlugin,
    TextClaim,
)
from services.telegram.screens import SectionScreens
from services.telegram.sections import SectionKey, Sections, require
from services.telegram.text import bold, html

logger = logging.getLogger(__name__)

HELP_COMMAND: Final = "help"
START_COMMAND: Final = "start"
HELP_DESCRIPTION: Final = "Что умеет бот"
# Справка стоит последней в меню команд
HELP_ORDER: Final = 1000
HELP_BUTTON: Final = "❓ Помощь"
MENU_PER_ROW: Final = 2
# Подписи прежнего меню: оно остаётся на телефоне, пока бот не пришлёт новое
LEGACY_MENU: Final[Mapping[str, str]] = {"📅 Сегодня": "today", "📆 Завтра": "tomorrow"}
HELP_INTRO: Final = (
    bold("Осьминог"),
    "Кнопки под полем ввода — это разделы. Открой раздел и нажми «➕ …» внизу:"
    " следующее сообщение уйдёт именно туда. В карточке трекера так добавляются"
    " цитата, мысль и кадр, в карточке публикации — картинка и цитата, в дневник, музей,"
    " мудборды и назначения врача можно прислать фото с подписью.",
    "Можно и без разделов: напиши или надиктуй что угодно, запись сохранится во"
    " «Входящие», а кнопки под ней разложат её по разделам. Если раздел не тот,"
    " «↩️ Не туда» вернёт запись к выбору.",
    "Начни с ключевого слова, и запись сразу уйдёт в раздел: <i>Фильм Дюна, посоветовала"
    " Маша</i>, <i>Книга …</i>, <i>Сериал …</i>, <i>Купить …</i>, <i>Идея …</i>,"
    " <i>Цель …</i>, <i>Дневник …</i>, <i>Дело …</i>, <i>План …</i>, <i>Картина …</i>,"
    " <i>Назначение …</i>, <i>Пост …</i>, <i>Баг …</i>."
    " До первой запятой — название, дальше — комментарий, #слова становятся тегами.",
    "В зале нажми «🏋 Зал»: придёт список упражнений. Пришли номер упражнения, потом"
    " числа <i>вес повторы подходы</i>, например <i>40 10 3</i>. Подходы соберутся"
    " в запись «Спорт» за сегодня.",
)
GREETING_HEAD: Final = "👋 Привет! Я бот «Осьминога»."
COMMAND_PREFIX: Final = "/"
NOTE_GONE: Final = "Этой заметки больше нет"
NOTE_SAVED: Final = "📥 Сохранено во «Входящие»"
NOTE_RETURNED: Final = "↩️ Снова во «Входящих»"
RECORD_GONE: Final = "Этой записи больше нет"
RECORD_REMOVED: Final = "🗑 Запись без текста удалена"
FILED: Final = "Готово"
CANCELLED: Final = "Отменено"
# Кнопки, после которых бот продолжает ждать ввод; остальные сбрасывают ожидание
KEEPS_WAITING: Final = frozenset(
    {
        Action.ASK,
        Action.CANCEL,
        Action.PHOTO_DIARY,
        Action.PHOTO_MUSEUM,
        Action.PHOTO_PRESCRIPTION,
        Action.PHOTO_MOODBOARD,
        Action.MOODBOARD_SAVE,
    }
)
VOICE_HINT: Final = (
    "🎙 Голосовые я не слышу — мне нужен текст. Включи расшифровку при записи"
    " в Telegram или продиктуй с микрофона клавиатуры, и я разложу запись по разделам."
)
CHOOSE_INTRO: Final = "📂 Запись из «Входящих»"
UNKNOWN_BUTTON: Final = "Кнопка устарела, запроси данные заново"
STALE_BUTTON: Final = "устаревшая"

type Clock = Callable[[ZoneInfo], date]


def today_in(zone: ZoneInfo) -> date:
    """
    Сегодняшняя дата в часовом поясе пользователя
    """
    return datetime.now(zone).date()


def split_command(text: str) -> tuple[str, str]:
    """
    Команда без «/» и имени бота и текст после неё: «/add@bot Купить хлеб»
    """
    head, _, rest = text.strip().partition(" ")
    return head.removeprefix("/").partition("@")[0].lower(), rest.strip()


def help_text(commands: Mapping[str, str]) -> str:
    """
    Справка: как пользоваться ботом и команды подключённых разделов
    """
    listed = "\n".join(f"/{name} — {html(text)}" for name, text in commands.items())
    return "\n\n".join([*HELP_INTRO, listed])


def menu_rows(plugins: Iterable[SectionPlugin]) -> tuple[tuple[str, ...], ...]:
    """
    Кнопки разделов под полем ввода по два в ряд и помощь последней строкой
    """
    entries = sorted((plugin.menu for plugin in plugins if plugin.menu), key=lambda e: e.order)
    labels = [entry.label for entry in entries]
    rows = [
        tuple(labels[index : index + MENU_PER_ROW]) for index in range(0, len(labels), MENU_PER_ROW)
    ]
    return (*rows, (HELP_BUTTON,))


class BotService:
    """
    Отвечает допущенному пользователю данными разделов приложения

    Остальных бот молча игнорирует: ответ подтвердил бы, что бот жив и чей он.
    """

    def __init__(
        self,
        messenger: Messenger,
        sections: Sections,
        zone: ZoneInfo,
        clock: Clock = today_in,
        journal: Journal | None = None,
        links: WatchLinkIssuer | None = None,
        destinations: Mapping[Destination, DestinationHandler] | None = None,
        inputs: PendingInputs | None = None,
    ) -> None:
        """
        Запомнить отправку сообщений, разделы, часовой пояс и часы, журнал, выдачу ссылок,
        разделы для быстрой записи и ожидания ввода; собрать разделы бота
        """
        today = partial(clock, zone)
        self._messenger = messenger
        self._sections = sections
        self._journal = journal or BotJournal()
        self._destinations = destinations or {}
        self._flow = InputFlow(
            messenger, inputs or PendingInputs(), self._destinations, today, sections
        )
        screens = SectionScreens(self._destinations, today, sections)
        context = BotContext(
            messenger, sections, zone, today, self._journal, links, self._destinations, screens
        )
        self._plugins = [plugin(context) for plugin in PLUGINS]
        connected = [plugin for plugin in self._plugins if plugin.connected]
        self._listed = self._listed_commands(connected)
        self._help_text = help_text(self._listed)
        self._menu = menu_rows(connected)
        self._menu_commands: Mapping[str, str] = {
            **LEGACY_MENU,
            **{plugin.menu.label: plugin.menu.command for plugin in self._plugins if plugin.menu},
            HELP_BUTTON: HELP_COMMAND,
        }
        routes = [item for plugin in self._plugins for item in plugin.commands()]
        self._commands: Mapping[str, CommandHandler] = {
            START_COMMAND: self._start,
            **{item.name: item.handler for item in routes},
            HELP_COMMAND: self._help,
        }
        self._buttons: dict[Action, ButtonRoute] = self._core_buttons()
        for plugin in self._plugins:
            self._buttons |= plugin.buttons()

    @property
    def commands(self) -> Mapping[str, str]:
        """
        Меню команд Telegram: команды подключённых разделов и справка
        """
        return self._listed

    async def handle(self, settings: BotSettings, incoming: Incoming) -> None:
        """
        Ответить на сообщение или нажатие кнопки, если пользователь допущен
        """
        if not allows(settings, incoming):
            logger.warning("Бот проигнорировал событие пользователя %s", incoming.user_id)
            # Текст чужого сообщения не сохраняется: только кто и где писал
            where = "в личном чате" if incoming.private else "в группе или канале"
            self._journal.record(
                EventKind.IGNORED, f"Пользователь {incoming.user_id} {where}: проигнорирован"
            )
            return
        request = Request(settings.token, incoming, settings.watch_url)
        if incoming.callback_id is not None:
            await self._on_button(request)
        elif incoming.text:
            await self._on_text(request)
        elif incoming.photo or incoming.video:
            await self._on_media(request)
        elif incoming.voice:
            self._journal.record(EventKind.COMMAND, "Голосовое: подсказка про текст")
            await self._messenger.send(request.token, request.chat_id, Reply(VOICE_HINT))

    def _listed_commands(self, connected: Iterable[SectionPlugin]) -> Mapping[str, str]:
        """
        Меню команд по порядку: команды подключённых разделов и справка последней
        """
        help_route = CommandRoute(HELP_COMMAND, HELP_DESCRIPTION, HELP_ORDER, self._help)
        routes = [*(item for plugin in connected for item in plugin.commands()), help_route]
        return {item.name: item.description for item in sorted(routes, key=lambda r: r.order)}

    def _core_buttons(self) -> dict[Action, ButtonRoute]:
        """
        Кнопки быстрой записи и ожидания ввода, общие для всех разделов
        """
        return {
            Action.SORT: ButtonRoute("выбор раздела", self._show_choice),
            Action.MOVE: ButtonRoute("запись в раздел", self._move_note),
            Action.PLACE: ButtonRoute("место в разделе", self._move_note_to_place),
            Action.PLACES: ButtonRoute("места внутри", self._show_places),
            Action.UNDO: ButtonRoute("не туда", self._undo),
            Action.ASK: ButtonRoute("добавить", self._ask),
            Action.CANCEL: ButtonRoute("отмена", self._cancel),
            Action.PHOTO_DIARY: ButtonRoute("фото в дневник", self._photo_to_diary),
            Action.PHOTO_MUSEUM: ButtonRoute(
                "фото в музей", partial(self._photo_to, Destination.ARTWORK)
            ),
            Action.PHOTO_PRESCRIPTION: ButtonRoute(
                "фото в назначения", partial(self._photo_to, Destination.PRESCRIPTION)
            ),
            Action.PHOTO_MOODBOARD: ButtonRoute("фото в мудборды", self._choose_moodboard_folder),
            Action.MOODBOARD_SAVE: ButtonRoute("папка мудбордов", self._photo_to_moodboards),
        }

    async def _on_text(self, request: Request) -> None:
        """
        Выполнить команду или сохранить текст заметкой; ошибка раздела становится понятным
        ответом

        Текст заметки в журнал не попадает: в нём может быть личное.
        """
        text = (request.incoming.text or "").strip()
        if (claim := self._claim(request, text)) is not None:
            # Сообщение раздела пишется сразу, мимо быстрой записи и ожидания ввода
            self._flow.forget(request.chat_id)
            await self._reply(request, claim.label, claim.reply)
            return
        command = text in self._menu_commands or text.startswith(COMMAND_PREFIX)
        pending = None if command else self._flow.current(request.chat_id)
        if pending is not None and pending.target == Target.PHOTO:
            # Фото без цели забывается, как только пользователь пишет дальше
            self._flow.forget(request.chat_id)
            pending = None
        if command or (pending is None and not self._captures(text)):
            self._flow.forget(request.chat_id)
            name, argument = self._command(text)
            action, label = self._commands.get(name, self._help), f"Команда {text}"
        elif pending is not None:
            action, argument, label = self._take_text, text, "Добавление из раздела"
        else:
            action, argument, label = self._capture, text, "Быстрая запись"
        await self._reply(request, label, action(request, argument))

    def _claim(self, request: Request, text: str) -> TextClaim | None:
        """
        Раздел, который забирает сообщение себе; кнопки меню всегда остаются командами
        """
        if text in self._menu_commands:
            return None
        claims = (plugin.claim_text(request, text) for plugin in self._plugins)
        return next((claim for claim in claims if claim is not None), None)

    def _command(self, text: str) -> tuple[str, str]:
        """
        Команда и её аргумент из текста команды или подписи кнопки меню
        """
        if text in self._menu_commands:
            return self._menu_commands[text], ""
        return split_command(text)

    async def _on_media(self, request: Request) -> None:
        """
        Положить фото или видео в кадр позиции или дневник; подпись в журнал не попадает
        """
        incoming = request.incoming
        media = MediaInput(
            incoming.video or incoming.photo or "",
            video=incoming.video is not None,
            caption=incoming.caption,
            size=incoming.file_size,
            group=incoming.media_group,
        )
        reply = self._flow.take_media(request.token, request.chat_id, media)
        await self._reply(request, "Фото или видео", reply)

    async def _reply(self, request: Request, label: str, pending: Awaitable[Reply | None]) -> None:
        """
        Дождаться ответа и отправить его; ошибка раздела становится понятным ответом

        None — ответ не нужен: так молча ложатся остальные файлы альбома.
        """
        try:
            reply = await pending
        except IntegrationError as error:
            self._journal.record(EventKind.ERROR, f"{label}: {error}")
            reply = Reply(f"⚠️ {html(error)}")
        else:
            self._journal.record(EventKind.COMMAND, label)
        if reply is not None:
            await self._messenger.send(request.token, request.chat_id, reply)

    async def _take_text(self, request: Request, text: str) -> Reply:
        """
        Положить текст туда, куда пользователь нацелился кнопкой «Добавить»
        """
        pending = self._flow.current(request.chat_id)
        if pending is None:
            return await self._capture(request, text)
        return await self._flow.take_text(request.token, request.chat_id, pending, text)

    async def _on_button(self, request: Request) -> None:
        """
        Выполнить действие кнопки и подтвердить нажатие коротким ответом
        """
        incoming = request.incoming
        label = STALE_BUTTON
        try:
            callback = Callback.parse(incoming.callback_data or "")
            pressed = self._buttons[callback.action]
            label = pressed.label
            if callback.action not in KEEPS_WAITING:
                # Пользователь занялся другим: текст после этого не должен уйти в старую цель
                self._flow.forget(request.chat_id)
            notice = await pressed.handler(request, callback)
        except CallbackError:
            notice = UNKNOWN_BUTTON
            self._journal.record(EventKind.ERROR, f"Кнопка «{label}»: {notice}")
        except IntegrationError as error:
            notice = f"⚠️ {error}"
            self._journal.record(EventKind.ERROR, f"Кнопка «{label}»: {error}")
        else:
            details = f": {notice}" if notice else ""
            self._journal.record(EventKind.BUTTON, f"Кнопка «{label}»{details}")
        try:
            await self._messenger.answer_callback(request.token, incoming.callback_id or "", notice)
        except TelegramError:
            # После долгой отправки файла Telegram уже не принимает ответ на нажатие
            logger.info("Нажатие кнопки не подтверждено: Telegram отказал")

    async def _start(self, request: Request, argument: str) -> Reply:
        """
        Приветствие со списком команд и меню под полем ввода
        """
        return Reply(f"{GREETING_HEAD}\n\n{self._help_text}", menu=self._menu)

    async def _help(self, request: Request, argument: str) -> Reply:
        """
        Список команд; меню под полем ввода возвращается, если его скрыли
        """
        return Reply(self._help_text, menu=self._menu)

    async def _ask(self, request: Request, callback: Callback) -> None:
        """
        «Добавить»: попросить следующим сообщением текст или фото
        """
        reply = await self._flow.ask(request.chat_id, callback)
        await self._messenger.send(request.token, request.chat_id, reply)

    async def _cancel(self, request: Request, callback: Callback) -> str:
        """
        Отменить ожидание ввода и убрать кнопку из просьбы
        """
        reply = await self._flow.cancel(request.chat_id)
        await self._messenger.edit(request.token, request.incoming.chat, reply)
        return CANCELLED

    async def _photo_to_diary(self, request: Request, callback: Callback) -> None:
        """
        Положить в дневник фото, присланное без цели
        """
        reply = await self._flow.photo_to_diary(request.token, request.chat_id)
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _photo_to(self, key: Destination, request: Request, callback: Callback) -> None:
        """
        Положить в раздел с фотографиями фото, присланное без цели
        """
        reply = await self._flow.photo_to(request.token, request.chat_id, key)
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _choose_moodboard_folder(self, request: Request, callback: Callback) -> None:
        """
        Спросить, в какую папку мудбордов положить фото, присланное без цели
        """
        reply = await self._flow.choose_moodboard_folder(request.token, request.chat_id)
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _photo_to_moodboards(self, request: Request, callback: Callback) -> None:
        """
        Положить фото, присланное без цели, в выбранную папку мудбордов
        """
        folder_id = unpack_folder(callback.arg(0))
        reply = await self._flow.photo_to_moodboards(request.token, request.chat_id, folder_id)
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    def _captures(self, text: str) -> bool:
        """
        Сохранит ли бот текст: есть «Входящие» или раздел по первому слову
        """
        return self._sections.notes is not None or route(text)[0] in self._destinations

    async def _capture(self, request: Request, text: str) -> Reply:
        """
        Положить текст в раздел по первому слову, а иначе во «Входящие» с выбором раздела

        Разделу, где нужно выбрать место, текст сначала сохраняется во «Входящие»,
        чтобы он не потерялся, пока выбор не сделан.
        """
        key, rest = route(text)
        if key is not None and (handler := self._destinations.get(key)) is not None:
            if not handler.needs_place:
                return saved_reply(key, handler, await handler.save(rest))
            note_id = await self._notes().create(rest, hashtags(rest))
            return places_reply(note_id, rest, key, handler, await handler.places())
        notes = self._notes()
        note_id = await notes.create(text, hashtags(text))
        if self._destinations:
            return choose_reply(note_id, text, self._destinations, NOTE_SAVED)
        note = await notes.note(note_id)
        return note_reply(note, NOTE_SAVED) if note is not None else Reply(NOTE_SAVED)

    async def _note_text(self, note_id: str) -> str | None:
        """
        Текст записи «Входящих» для раздела; None, если записи нет
        """
        note = await self._notes().note(note_id)
        return None if note is None else joined(note.get("title"), note.get("body"))

    async def _show_choice(self, request: Request, callback: Callback) -> str | None:
        """
        Показать выбор раздела для записи «Входящих» в том же сообщении
        """
        note_id = unpack_id(callback.arg(0))
        if (text := await self._note_text(note_id)) is None:
            return NOTE_GONE
        reply = choose_reply(note_id, text, self._destinations, CHOOSE_INTRO)
        await self._messenger.edit(request.token, request.incoming.chat, reply)
        return None

    async def _move_note(self, request: Request, callback: Callback) -> str | None:
        """
        Переложить запись «Входящих» в раздел или предложить выбрать место внутри него
        """
        note_id = unpack_id(callback.arg(0))
        key, handler = self._flow.handler(callback.arg(1))
        if (text := await self._note_text(note_id)) is None:
            return NOTE_GONE
        if handler.needs_place:
            reply = places_reply(note_id, text, key, handler, await handler.places())
            await self._messenger.edit(request.token, request.incoming.chat, reply)
            return None
        return await self._file(request, note_id, text, key, handler, None)

    async def _show_places(self, request: Request, callback: Callback) -> str | None:
        """
        Показать места внутри выбранного места, например части проекта
        """
        note_id, parent = unpack_id(callback.arg(0)), unpack_place(callback.arg(1))
        key, handler = self._flow.handler(callback.arg(2))
        if (text := await self._note_text(note_id)) is None:
            return NOTE_GONE
        places = await handler.places(parent)
        reply = places_reply(note_id, text, key, handler, places, inner=True)
        await self._messenger.edit(request.token, request.incoming.chat, reply)
        return None

    async def _move_note_to_place(self, request: Request, callback: Callback) -> str | None:
        """
        Переложить запись «Входящих» в план или баги выбранного сервиса или проекта

        Старые кнопки без третьего аргумента вели в планы.
        """
        note_id, place_id = unpack_id(callback.arg(0)), unpack_place(callback.arg(1))
        code = callback.args[2] if len(callback.args) > 2 else Destination.ROADMAP.value
        key, handler = self._flow.handler(code)
        if (text := await self._note_text(note_id)) is None:
            return NOTE_GONE
        return await self._file(request, note_id, text, key, handler, place_id)

    async def _file(
        self,
        request: Request,
        note_id: str,
        text: str,
        key: Destination,
        handler: DestinationHandler,
        place_id: str | None,
    ) -> str:
        """
        Сохранить текст в раздел, затем убрать его из «Входящих» и показать итог

        Порядок защищает от потери: при сбое удаления запись останется в обоих местах.
        """
        saved = await handler.save(text, place_id)
        await self._notes().delete(note_id)
        await self._messenger.edit(
            request.token, request.incoming.chat, saved_reply(key, handler, saved)
        )
        return FILED

    async def _undo(self, request: Request, callback: Callback) -> str | None:
        """
        «Не туда»: вернуть запись во «Входящие» и снова предложить разделы

        Запись сначала сохраняется во «Входящие» и только потом удаляется из раздела.
        """
        _, handler = self._flow.handler(callback.arg(0))
        record_id = unpack_id(callback.arg(1))
        if (text := await handler.text_of(record_id, callback.args[2:])) is None:
            return RECORD_GONE
        if not text:
            # Фото в дневнике без подписи: во «Входящие» возвращать нечего
            await handler.remove(record_id)
            await self._messenger.edit(request.token, request.incoming.chat, Reply(RECORD_REMOVED))
            return RECORD_REMOVED
        note_id = await self._notes().create(text, hashtags(text))
        await handler.remove(record_id)
        reply = choose_reply(note_id, text, self._destinations, NOTE_RETURNED)
        await self._messenger.edit(request.token, request.incoming.chat, reply)
        return NOTE_RETURNED

    def _notes(self) -> Notes:
        """
        Заметки или понятный отказ, если их адрес не настроен
        """
        return require(self._sections.notes, SectionKey.NOTES)


__all__ = ["BotService", "Clock", "Request", "split_command", "today_in"]
