"""
Ответы бота на команды и кнопки допущенного пользователя
"""

import logging
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Final
from zoneinfo import ZoneInfo

from services.common.errors import IntegrationError
from services.telegram.access import allows
from services.telegram.callbacks import Action, Callback, CallbackError, unpack_day, unpack_id
from services.telegram.contracts import (
    BotSettings,
    FileTooLargeError,
    Incoming,
    Journal,
    Messenger,
    Notes,
    Planner,
    Reply,
    SectionUnavailableError,
    TelegramError,
    Tracker,
    WatchLinkIssuer,
)
from services.telegram.journal import BotJournal, EventKind
from services.telegram.media import (
    READY_PLAYBACK,
    VIDEO_KIND,
    find_media,
    item_photos,
    media_upload,
)
from services.telegram.notes_views import goals_reply, hashtags, note_reply, notes_reply
from services.telegram.text import bold, html
from services.telegram.views import (
    day_reply,
    item_reply,
    media_label,
    quotes_reply,
    tracker_reply,
    watch_reply,
)

logger = logging.getLogger(__name__)

# Меню команд в Telegram: имя без «/» и описание
COMMANDS: Final[Mapping[str, str]] = {
    "today": "План на сегодня",
    "tomorrow": "План на завтра",
    "add": "Добавить дело на сегодня: /add текст",
    "tracker": "Что сейчас читаю, смотрю и играю",
    "notes": "Последние заметки",
    "find": "Найти заметку: /find слово",
    "goals": "Активные цели с прогрессом шагов",
    "help": "Что умеет бот",
}
# Постоянные кнопки под полем ввода: нажатие присылает их текст, бот понимает его как команду
MENU_COMMANDS: Final[Mapping[str, str]] = {
    "📅 Сегодня": "today",
    "📆 Завтра": "tomorrow",
    "🎬 Трекер": "tracker",
    "📝 Заметки": "notes",
    "❓ Помощь": "help",
}
MENU_ROWS: Final = (("📅 Сегодня", "📆 Завтра"), ("🎬 Трекер", "📝 Заметки"), ("❓ Помощь",))
HELP_TEXT: Final = "\n".join(
    [
        bold("Осьминог"),
        "",
        "Кнопки под полем ввода открывают план дня, трекер и заметки. Команды:",
        *(f"/{name} — {html(text)}" for name, text in COMMANDS.items()),
        "",
        "Под планом дня отмечай дела и листай дни, в карточке трекера — серии, цитаты,",
        "кадры и файлы. Из приложения сюда можно прислать план дня и карточку трекера.",
        "",
        "Любой текст без команды сохраняется заметкой во «Входящие», #слова становятся",
        "тегами. Под заметкой можно взять её в план дня, сделать идеей или целью и создать",
        "заготовку поста.",
    ]
)
GREETING: Final = f"👋 Привет! Я бот «Осьминога».\n\n{HELP_TEXT}"
# Как кнопки называются в журнале
BUTTON_LABELS: Final[Mapping[Action, str]] = {
    Action.DAY: "день",
    Action.DONE: "отметка дела",
    Action.TRACKER: "что сейчас",
    Action.ITEM: "карточка трекера",
    Action.PROGRESS: "прогресс",
    Action.QUOTES: "цитаты",
    Action.FRAMES: "кадры",
    Action.MEDIA: "файл",
    Action.NOTE: "заметка",
    Action.NOTES: "последние заметки",
    Action.NOTE_DAY: "заметка в план дня",
    Action.NOTE_KIND: "вид заметки",
    Action.NOTE_POST: "заготовка поста",
}
TITLE_LIMIT: Final = 200
COMMAND_PREFIX: Final = "/"
NOTES_LIST_LIMIT: Final = 10
SEARCH_LIMIT: Final = 200
NO_PLANNER: Final = "План дня не подключён к боту"
NO_TRACKER: Final = "Трекер не подключён к боту"
NO_NOTES: Final = "Заметки не подключены к боту"
NOTE_GONE: Final = "Этой заметки больше нет"
NOTE_SAVED: Final = "📥 Сохранено во «Входящие»"
NOTE_KIND_CHANGED: Final[Mapping[str, str]] = {
    "note": "Теперь это заметка",
    "idea": "Теперь это идея",
    "goal": "Теперь это цель",
}
FIND_HINT: Final = "Напиши, что искать: /find осьминог"
ITEM_GONE: Final = "Позиции больше нет в трекере"
PLAN_ITEM_GONE: Final = "Этого дела больше нет"
UNKNOWN_BUTTON: Final = "Кнопка устарела, запроси данные заново"
WATCH_NOT_CONFIGURED: Final = (
    "Файл больше 50 МБ. Чтобы смотреть такие по ссылке, укажи адрес просмотра"
    " в записи telegram.watch_url"
)

type Clock = Callable[[ZoneInfo], date]


def today_in(zone: ZoneInfo) -> date:
    """
    Сегодняшняя дата в часовом поясе пользователя
    """
    return datetime.now(zone).date()


@dataclass(frozen=True, slots=True)
class Request:
    """
    Событие допущенного пользователя с токеном, которым на него отвечать
    """

    token: str
    incoming: Incoming
    # Адрес сервиса просмотра из настроек бота, пусто — не настроен
    watch_url: str = ""

    @property
    def chat_id(self) -> int:
        """
        Личный чат пользователя
        """
        return self.incoming.chat.chat_id


def split_command(text: str) -> tuple[str, str]:
    """
    Команда без «/» и имени бота и текст после неё: «/add@bot Купить хлеб»
    """
    head, _, rest = text.strip().partition(" ")
    return head.removeprefix("/").partition("@")[0].lower(), rest.strip()


class BotService:
    """
    Отвечает допущенному пользователю данными плана дня и трекера

    Остальных бот молча игнорирует: ответ подтвердил бы, что бот жив и чей он.
    """

    def __init__(
        self,
        messenger: Messenger,
        planner: Planner | None,
        tracker: Tracker | None,
        zone: ZoneInfo,
        clock: Clock = today_in,
        journal: Journal | None = None,
        links: WatchLinkIssuer | None = None,
        notes: Notes | None = None,
    ) -> None:
        """
        Запомнить отправку сообщений, разделы, часовой пояс, часы, журнал и выдачу ссылок
        """
        self._notes = notes
        self._journal = journal or BotJournal()
        self._links = links
        self._messenger = messenger
        self._planner = planner
        self._tracker = tracker
        self._zone = zone
        self._clock = clock
        self._commands: Mapping[str, Callable[[Request, str], Awaitable[Reply]]] = {
            "start": self._start,
            "help": self._help,
            "today": self._today,
            "tomorrow": self._tomorrow,
            "add": self._add,
            "tracker": self._tracker_now,
            "notes": self._recent_notes,
            "find": self._find_notes,
            "goals": self._goals,
        }
        self._buttons: Mapping[Action, Callable[[Request, Callback], Awaitable[str | None]]] = {
            Action.DAY: self._show_day,
            Action.DONE: self._toggle_done,
            Action.TRACKER: self._show_tracker,
            Action.ITEM: self._show_item,
            Action.PROGRESS: self._set_progress,
            Action.QUOTES: self._send_quotes,
            Action.FRAMES: self._send_frames,
            Action.MEDIA: self._send_media,
            Action.NOTE: self._show_note,
            Action.NOTES: self._show_recent_notes,
            Action.NOTE_DAY: self._set_note_day_plan,
            Action.NOTE_KIND: self._set_note_kind,
            Action.NOTE_POST: self._draft_post,
        }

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

    async def _on_text(self, request: Request) -> None:
        """
        Выполнить команду или сохранить текст заметкой; ошибка раздела становится понятным
        ответом

        Текст заметки в журнал не попадает: в нём может быть личное.
        """
        text = (request.incoming.text or "").strip()
        if text in MENU_COMMANDS or text.startswith(COMMAND_PREFIX) or self._notes is None:
            name, argument = (
                (MENU_COMMANDS[text], "") if text in MENU_COMMANDS else split_command(text)
            )
            action, label = self._commands.get(name, self._help), f"Команда {text}"
        else:
            action, argument, label = self._capture, text, "Заметка во «Входящие»"
        try:
            reply = await action(request, argument)
        except IntegrationError as error:
            self._journal.record(EventKind.ERROR, f"{label}: {error}")
            reply = Reply(f"⚠️ {html(error)}")
        else:
            self._journal.record(EventKind.COMMAND, label)
        await self._messenger.send(request.token, request.chat_id, reply)

    async def _on_button(self, request: Request) -> None:
        """
        Выполнить действие кнопки и подтвердить нажатие коротким ответом
        """
        incoming = request.incoming
        label = "устаревшая"
        try:
            callback = Callback.parse(incoming.callback_data or "")
            label = BUTTON_LABELS[callback.action]
            notice = await self._buttons[callback.action](request, callback)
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
        return Reply(GREETING, menu=MENU_ROWS)

    async def _help(self, request: Request, argument: str) -> Reply:
        """
        Список команд; меню под полем ввода возвращается, если его скрыли
        """
        return Reply(HELP_TEXT, menu=MENU_ROWS)

    async def _today(self, request: Request, argument: str) -> Reply:
        """
        План на сегодня
        """
        return await self._day(self._clock(self._zone))

    async def _tomorrow(self, request: Request, argument: str) -> Reply:
        """
        План на завтра
        """
        return await self._day(self._clock(self._zone) + timedelta(days=1))

    async def _add(self, request: Request, argument: str) -> Reply:
        """
        Добавить дело на сегодня и показать обновлённый день
        """
        title = argument[:TITLE_LIMIT].strip()
        if not title:
            return Reply("Напиши дело после команды: /add Купить хлеб")
        day = self._clock(self._zone)
        await self._require_planner().add_item(day, title)
        return await self._day(day)

    async def _tracker_now(self, request: Request, argument: str) -> Reply:
        """
        Что сейчас читаю, смотрю и играю
        """
        return tracker_reply(await self._require_tracker().in_progress(), self._clock(self._zone))

    async def _capture(self, request: Request, text: str) -> Reply:
        """
        Сохранить текст заметкой во «Входящие»; #слова становятся тегами
        """
        notes = self._require_notes()
        note_id = await notes.create(text, hashtags(text))
        note = await notes.note(note_id)
        return note_reply(note, NOTE_SAVED) if note is not None else Reply(NOTE_SAVED)

    async def _recent_notes(self, request: Request, argument: str) -> Reply:
        """
        Последние изменённые заметки
        """
        notes = await self._require_notes().recent(NOTES_LIST_LIMIT)
        return notes_reply("Последние заметки", notes, "Заметок пока нет: просто напиши мне.")

    async def _find_notes(self, request: Request, argument: str) -> Reply:
        """
        Заметки, найденные по словам, началу слова или тексту шагов
        """
        query = argument[:SEARCH_LIMIT].strip()
        if not query:
            return Reply(FIND_HINT)
        notes = await self._require_notes().search(query, NOTES_LIST_LIMIT)
        return notes_reply(f"Найдено: {query}", notes, "Ничего не нашлось.")

    async def _goals(self, request: Request, argument: str) -> Reply:
        """
        Активные цели с прогрессом шагов
        """
        return goals_reply(await self._require_notes().goals(NOTES_LIST_LIMIT))

    async def _show_note(self, request: Request, callback: Callback) -> str | None:
        """
        Открыть карточку заметки в том же сообщении
        """
        note = await self._require_notes().note(unpack_id(callback.arg(0)))
        if note is None:
            return NOTE_GONE
        await self._messenger.edit(request.token, request.incoming.chat, note_reply(note))
        return None

    async def _show_recent_notes(self, request: Request, callback: Callback) -> None:
        """
        Вернуться к последним заметкам в том же сообщении
        """
        reply = await self._recent_notes(request, "")
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _set_note_day_plan(self, request: Request, callback: Callback) -> str | None:
        """
        Поставить или снять отметку «в план дня»; кнопка хранит значение, а не «переключить»
        """
        day_plan = callback.arg(1) == "1"
        notice = "Будет в подсказках плана дня" if day_plan else "Убрано из подсказок плана дня"
        return await self._change_note(request, callback, {"day_plan": day_plan}, notice)

    async def _set_note_kind(self, request: Request, callback: Callback) -> str | None:
        """
        Сделать запись заметкой, идеей или целью
        """
        kind = callback.arg(1)
        if kind not in NOTE_KIND_CHANGED:
            raise CallbackError("Неизвестный вид заметки")
        return await self._change_note(request, callback, {"kind": kind}, NOTE_KIND_CHANGED[kind])

    async def _draft_post(self, request: Request, callback: Callback) -> str | None:
        """
        Создать заготовку поста из записи; повторное нажатие не создаёт вторую
        """
        if not await self._require_notes().draft_post(unpack_id(callback.arg(0))):
            return NOTE_GONE
        await self._show_note(request, callback)
        return "Заготовка поста готова в разделе «Публикации»"

    async def _change_note(
        self, request: Request, callback: Callback, fields: Mapping[str, Any], notice: str
    ) -> str | None:
        """
        Изменить запись и перерисовать карточку
        """
        if not await self._require_notes().update(unpack_id(callback.arg(0)), fields):
            return NOTE_GONE
        await self._show_note(request, callback)
        return notice

    async def _show_day(self, request: Request, callback: Callback) -> None:
        """
        Показать другой день в том же сообщении
        """
        reply = await self._day(unpack_day(callback.arg(0)))
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _toggle_done(self, request: Request, callback: Callback) -> str | None:
        """
        Отметить дело и перерисовать день; кнопка хранит нужное значение, а не «переключить»
        """
        item_id, done, day = unpack_id(callback.arg(0)), callback.arg(1) == "1", callback.arg(2)
        if not await self._require_planner().set_done(item_id, done):
            return PLAN_ITEM_GONE
        await self._show_day(request, Callback(Action.DAY, (day,)))
        return "Сделано" if done else "Возвращено в план"

    async def _show_tracker(self, request: Request, callback: Callback) -> None:
        """
        Вернуться к списку «что сейчас»
        """
        reply = tracker_reply(await self._require_tracker().in_progress(), self._clock(self._zone))
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _show_item(self, request: Request, callback: Callback) -> str | None:
        """
        Открыть карточку позиции в том же сообщении
        """
        item = await self._require_tracker().item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        await self._messenger.edit(request.token, request.incoming.chat, item_reply(item))
        return None

    async def _set_progress(self, request: Request, callback: Callback) -> str | None:
        """
        Записать следующую серию или страницу и обновить карточку
        """
        tracker = self._require_tracker()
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
        item = await self._require_tracker().item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        await self._messenger.send(request.token, request.chat_id, quotes_reply(item))
        return None

    async def _send_frames(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать кадры позиции альбомом
        """
        tracker = self._require_tracker()
        item = await tracker.item(unpack_id(callback.arg(0)))
        if item is None:
            return ITEM_GONE
        if not (photos := await item_photos(tracker, item)):
            return "Кадров нет"
        await self._messenger.send_photos(request.token, request.chat_id, photos)
        return None

    async def _send_media(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать файл позиции до 50 МБ, а больший — ссылкой на просмотр с компьютера
        """
        tracker = self._require_tracker()
        item = await tracker.item(unpack_id(callback.arg(0)))
        media = find_media(item, unpack_id(callback.arg(1))) if item is not None else None
        if item is None or media is None:
            return "Файла больше нет"
        caption = f"{bold(item['title'])}\n{html(media_label(media))}"
        try:
            upload = await media_upload(tracker, media, caption)
        except FileTooLargeError:
            await self._messenger.send(
                request.token, request.chat_id, self._watch(request, item, media)
            )
            return None
        await self._messenger.send_file(request.token, request.chat_id, upload)
        return None

    def _watch(self, request: Request, item: Mapping[str, Any], media: Mapping[str, Any]) -> Reply:
        """
        Ссылка на просмотр большого файла; без настройки — объяснение, что настроить
        """
        if self._links is None or not request.watch_url:
            raise FileTooLargeError(WATCH_NOT_CONFIGURED)
        label = media_label(media)
        link = self._links.issue(
            request.watch_url,
            str(media["id_"]),
            f"{item['title']} · {label}",
            media.get("kind") == VIDEO_KIND and media.get("playback") == READY_PLAYBACK,
        )
        self._journal.record(EventKind.SHARED, f"Ссылка на просмотр: {item['title']} · {label}")
        return watch_reply(item, label, link, self._zone)

    async def _day(self, day: date) -> Reply:
        """
        Собранный план дня в виде сообщения
        """
        plan = await self._require_planner().day(day, self._zone.key)
        return day_reply(plan, day, self._zone)

    def _require_planner(self) -> Planner:
        """
        План дня или понятный отказ, если его адрес не настроен
        """
        if self._planner is None:
            raise SectionUnavailableError(NO_PLANNER)
        return self._planner

    def _require_notes(self) -> Notes:
        """
        Заметки или понятный отказ, если их адрес не настроен
        """
        if self._notes is None:
            raise SectionUnavailableError(NO_NOTES)
        return self._notes

    def _require_tracker(self) -> Tracker:
        """
        Трекер или понятный отказ, если его адрес не настроен
        """
        if self._tracker is None:
            raise SectionUnavailableError(NO_TRACKER)
        return self._tracker
