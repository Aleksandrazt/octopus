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
from services.telegram.albums import MediaInput
from services.telegram.callbacks import (
    Action,
    Callback,
    CallbackError,
    unpack_day,
    unpack_id,
    unpack_place,
)
from services.telegram.capture import Destination, route
from services.telegram.capture_views import choose_reply, places_reply, saved_reply
from services.telegram.care_screens import RECIPE_GONE, CareScreens
from services.telegram.contracts import (
    BotSettings,
    Care,
    DestinationHandler,
    Diary,
    FileTooLargeError,
    Incoming,
    Journal,
    Messenger,
    Museum,
    Notes,
    Planner,
    Publications,
    Reply,
    Roadmap,
    SectionUnavailableError,
    TelegramError,
    Tracker,
    WatchLinkIssuer,
    Wishlist,
)
from services.telegram.destinations import joined
from services.telegram.inputs import InputFlow
from services.telegram.journal import BotJournal, EventKind
from services.telegram.media import (
    READY_PLAYBACK,
    VIDEO_KIND,
    find_media,
    item_photos,
    media_upload,
)
from services.telegram.museum_screens import MuseumScreens
from services.telegram.notes_views import goals_reply, hashtags, note_reply, notes_reply
from services.telegram.pending import PendingInputs, Target
from services.telegram.publication_screens import POST_GONE, PublicationScreens
from services.telegram.screens import SectionScreens
from services.telegram.text import bold, html
from services.telegram.views import (
    day_reply,
    item_reply,
    media_label,
    quotes_reply,
    watch_reply,
)
from services.telegram.workout import WorkoutDiary, WorkoutLog, parse_numbers, workout_text

logger = logging.getLogger(__name__)

# Меню команд в Telegram: имя без «/» и описание
COMMANDS: Final[Mapping[str, str]] = {
    "today": "План на сегодня",
    "tomorrow": "План на завтра",
    "tracker": "Трекер: что сейчас и добавить новое",
    "notes": "Заметки, идеи и цели",
    "buy": "Покупки",
    "diary": "Дневник",
    "plans": "Планы развития",
    "museum": "Личный музей: работа дня и новая работа",
    "care": "Уход за кожей и лекарства на сегодня с отметками",
    "recipes": "Рецепты: продукты, шаги и «В план на сегодня»",
    "posts": "Публикации: картинки и цитаты к заготовкам",
    "gym": "Тренировка: список упражнений, дальше номер и «вес повторы подходы»",
    "add": "Дело на сегодня: /add текст",
    "find": "Найти заметку: /find слово",
    "goals": "Активные цели с прогрессом шагов",
    "help": "Что умеет бот",
}


@dataclass(frozen=True, slots=True)
class MenuSection:
    """
    Кнопка раздела под полем ввода: подпись, команда и нужный для неё раздел
    """

    label: str
    command: str
    section: str


# Разделы под полем ввода в порядке кнопок; раздел без адреса в меню не показывается
MENU_SECTIONS: Final = (
    MenuSection("📅 План дня", "today", "planner"),
    MenuSection("🎬 Трекер", "tracker", "tracker"),
    MenuSection("📝 Заметки", "notes", "notes"),
    MenuSection("🛒 Покупки", "buy", "wishlist"),
    MenuSection("📔 Дневник", "diary", "diary"),
    MenuSection("🧭 Планы", "plans", "roadmap"),
    MenuSection("🖼 Музей", "museum", "museum"),
    MenuSection("🌿 Уход", "care", "care"),
    MenuSection("✍️ Публикации", "posts", "publications"),
    MenuSection("🏋 Зал", "gym", "workout"),
)
HELP_BUTTON: Final = "❓ Помощь"
MENU_PER_ROW: Final = 2
# Подписи прежнего меню: оно остаётся на телефоне, пока бот не пришлёт новое
LEGACY_MENU: Final[Mapping[str, str]] = {"📅 Сегодня": "today", "📆 Завтра": "tomorrow"}
MENU_COMMANDS: Final[Mapping[str, str]] = {
    **LEGACY_MENU,
    **{section.label: section.command for section in MENU_SECTIONS},
    HELP_BUTTON: "help",
}
HELP_TEXT: Final = "\n\n".join(
    [
        bold("Осьминог"),
        "Кнопки под полем ввода — это разделы. Открой раздел и нажми «➕ …» внизу:"
        " следующее сообщение уйдёт именно туда. В карточке трекера так добавляются"
        " цитата, мысль и кадр, в карточке публикации — картинка и цитата, в дневник и музей"
        " можно прислать фото с подписью.",
        "Можно и без разделов: напиши или надиктуй что угодно, запись сохранится во"
        " «Входящие», а кнопки под ней разложат её по разделам. Если раздел не тот,"
        " «↩️ Не туда» вернёт запись к выбору.",
        "Начни с ключевого слова, и запись сразу уйдёт в раздел: <i>Фильм Дюна, посоветовала"
        " Маша</i>, <i>Книга …</i>, <i>Сериал …</i>, <i>Купить …</i>, <i>Идея …</i>,"
        " <i>Цель …</i>, <i>Дневник …</i>, <i>Дело …</i>, <i>План …</i>, <i>Картина …</i>,"
        " <i>Пост …</i>, <i>Баг …</i>."
        " До первой запятой — название, дальше — комментарий, #слова становятся тегами.",
        "В зале нажми «🏋 Зал»: придёт список упражнений. Пришли номер упражнения, потом"
        " числа <i>вес повторы подходы</i>, например <i>40 10 3</i>. Подходы соберутся"
        " в запись «Спорт» за сегодня.",
        "\n".join(f"/{name} — {html(text)}" for name, text in COMMANDS.items()),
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
    Action.SORT: "выбор раздела",
    Action.MOVE: "запись в раздел",
    Action.PLACE: "место в разделе",
    Action.UNDO: "не туда",
    Action.ASK: "добавить",
    Action.CANCEL: "отмена",
    Action.PHOTO_DIARY: "фото в дневник",
    Action.PHOTO_MUSEUM: "фото в музей",
    Action.ARTWORK: "работа музея",
    Action.ARTWORK_RANDOM: "другая работа",
    Action.ARTWORK_HALLS: "выбор зала",
    Action.ARTWORK_HANG: "работа в зал",
    Action.CARE: "день ухода",
    Action.DOSE: "отметка приёма",
    Action.RECIPES: "рецепты",
    Action.RECIPE: "рецепт",
    Action.RECIPE_PLAN: "рецепт в план дня",
    Action.POSTS: "публикации",
    Action.POST: "публикация",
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
NOTE_RETURNED: Final = "↩️ Снова во «Входящих»"
RECORD_GONE: Final = "Этой записи больше нет"
RECORD_REMOVED: Final = "🗑 Запись без текста удалена"
# Кнопки, после которых бот продолжает ждать ввод; остальные сбрасывают ожидание
KEEPS_WAITING: Final = frozenset(
    {Action.ASK, Action.CANCEL, Action.PHOTO_DIARY, Action.PHOTO_MUSEUM}
)
VOICE_HINT: Final = (
    "🎙 Голосовые я не слышу — мне нужен текст. Включи расшифровку при записи"
    " в Telegram или продиктуй с микрофона клавиатуры, и я разложу запись по разделам."
)
NOTE_KIND_CHANGED: Final[Mapping[str, str]] = {
    "note": "Теперь это заметка",
    "idea": "Теперь это идея",
    "goal": "Теперь это цель",
}
CHOOSE_INTRO: Final = "📂 Запись из «Входящих»"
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
        destinations: Mapping[Destination, DestinationHandler] | None = None,
        wishlist: Wishlist | None = None,
        diary: Diary | None = None,
        roadmap: Roadmap | None = None,
        inputs: PendingInputs | None = None,
        museum: Museum | None = None,
        care: Care | None = None,
        publications: Publications | None = None,
        workout: WorkoutDiary | None = None,
    ) -> None:
        """
        Запомнить отправку сообщений, разделы, часовой пояс, часы, журнал, выдачу ссылок,
        разделы для быстрой записи и ожидания ввода
        """
        self._notes = notes
        self._destinations = destinations or {}
        self._screens = SectionScreens(
            self._destinations,
            lambda: clock(zone),
            tracker=tracker,
            wishlist=wishlist,
            diary=diary,
            roadmap=roadmap,
        )
        self._flow = InputFlow(
            messenger,
            inputs or PendingInputs(),
            self._destinations,
            lambda: clock(zone),
            notes=notes,
            tracker=tracker,
            diary=diary,
            museum=museum,
            publications=publications,
        )
        self._posts = PublicationScreens(publications, Destination.POST in self._destinations)
        self._museum = MuseumScreens(
            messenger,
            museum,
            lambda: clock(zone),
            Destination.ARTWORK in self._destinations,
        )
        self._care = CareScreens(care, planner, lambda: clock(zone), zone.key)
        connected = {
            "planner": planner,
            "tracker": tracker,
            "notes": notes,
            "wishlist": wishlist,
            "diary": diary,
            "roadmap": roadmap,
            "museum": museum,
            "care": care,
            "publications": publications,
            "workout": workout,
        }
        self._workout = WorkoutLog(workout) if workout is not None else None
        labels = [item.label for item in MENU_SECTIONS if connected[item.section] is not None]
        rows = [
            labels[index : index + MENU_PER_ROW] for index in range(0, len(labels), MENU_PER_ROW)
        ]
        self._menu = (*map(tuple, rows), (HELP_BUTTON,))
        self._journal = journal or BotJournal()
        self._links = links
        self._messenger = messenger
        self._planner = planner
        self._tracker = tracker
        self._zone = zone
        self._clock = clock
        self._commands: Mapping[str, Callable[[Request, str], Awaitable[Reply | None]]] = {
            "start": self._start,
            "help": self._help,
            "today": self._today,
            "tomorrow": self._tomorrow,
            "add": self._add,
            "tracker": self._tracker_now,
            "notes": self._recent_notes,
            "find": self._find_notes,
            "goals": self._goals,
            "buy": self._purchases,
            "diary": self._diary_now,
            "plans": self._plans,
            "museum": self._museum_now,
            "care": self._care_now,
            "recipes": self._recipes_now,
            "posts": self._posts_now,
            "gym": self._gym,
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
            Action.SORT: self._show_choice,
            Action.MOVE: self._move_note,
            Action.PLACE: self._move_note_to_place,
            Action.UNDO: self._undo,
            Action.ASK: self._ask,
            Action.CANCEL: self._cancel,
            Action.PHOTO_DIARY: self._photo_to_diary,
            Action.PHOTO_MUSEUM: self._photo_to_museum,
            Action.ARTWORK: self._show_artwork,
            Action.ARTWORK_RANDOM: self._another_artwork,
            Action.ARTWORK_HALLS: self._artwork_halls,
            Action.ARTWORK_HANG: self._hang_artwork,
            Action.CARE: self._show_care_day,
            Action.DOSE: self._mark_dose,
            Action.RECIPES: self._show_recipes,
            Action.RECIPE: self._show_recipe,
            Action.RECIPE_PLAN: self._plan_recipe,
            Action.POSTS: self._show_posts,
            Action.POST: self._show_post,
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
        elif incoming.photo or incoming.video:
            await self._on_media(request)
        elif incoming.voice:
            self._journal.record(EventKind.COMMAND, "Голосовое: подсказка про текст")
            await self._messenger.send(request.token, request.chat_id, Reply(VOICE_HINT))

    async def _on_text(self, request: Request) -> None:
        """
        Выполнить команду или сохранить текст заметкой; ошибка раздела становится понятным
        ответом

        Текст заметки в журнал не попадает: в нём может быть личное.
        """
        text = (request.incoming.text or "").strip()
        if await self._workout_text(request, text):
            return
        command = text in MENU_COMMANDS or text.startswith(COMMAND_PREFIX)
        pending = None if command else self._flow.current(request.chat_id)
        if pending is not None and pending.target == Target.PHOTO:
            # Фото без цели забывается, как только пользователь пишет дальше
            self._flow.forget(request.chat_id)
            pending = None
        if command or (pending is None and not self._captures(text)):
            self._flow.forget(request.chat_id)
            name, argument = (
                (MENU_COMMANDS[text], "") if text in MENU_COMMANDS else split_command(text)
            )
            action, label = self._commands.get(name, self._help), f"Команда {text}"
        elif pending is not None:
            action, argument, label = self._take_text, text, "Добавление из раздела"
        else:
            action, argument, label = self._capture, text, "Быстрая запись"
        await self._reply(request, label, action(request, argument))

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
        label = "устаревшая"
        try:
            callback = Callback.parse(incoming.callback_data or "")
            label = BUTTON_LABELS[callback.action]
            if callback.action not in KEEPS_WAITING:
                # Пользователь занялся другим: текст после этого не должен уйти в старую цель
                self._flow.forget(request.chat_id)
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
        return Reply(GREETING, menu=self._menu)

    async def _help(self, request: Request, argument: str) -> Reply:
        """
        Список команд; меню под полем ввода возвращается, если его скрыли
        """
        return Reply(HELP_TEXT, menu=self._menu)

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
        Что сейчас читаю, смотрю и играю, и кнопки добавления новых позиций
        """
        return await self._screens.tracker()

    async def _purchases(self, request: Request, argument: str) -> Reply:
        """
        Планируемые покупки и кнопка добавления
        """
        return await self._screens.purchases()

    async def _gym(self, request: Request, argument: str) -> Reply:
        """
        Записать подход тренировки или показать тренировку за сегодня
        """
        if self._workout is None:
            return Reply("Дневник не подключён: тренировку некуда записать")
        day = self._clock(self._zone)
        if argument:
            return await self._workout.add(day, argument)
        return await self._workout.start(request.chat_id, day)

    async def _workout_text(self, request: Request, text: str) -> bool:
        """
        Подход тренировки: «зал жим 40×10» или, пока идёт тренировка, номер упражнения
        и числа «вес повторы подходы». True — сообщение ушло в тренировку
        """
        if self._workout is None or text in MENU_COMMANDS:
            return False
        line = workout_text(text)
        numbers = self._workout.active(request.chat_id) and parse_numbers(text) is not None
        if line is None and not numbers:
            return False
        # Подход пишется сразу, мимо быстрой записи и ожидания ввода
        self._flow.forget(request.chat_id)
        day = self._clock(self._zone)
        pending = (
            self._workout.add(day, line)
            if line
            else self._workout.numbers(request.chat_id, day, text)
            if numbers
            else self._workout.start(request.chat_id, day)
        )
        await self._reply(request, "Подход тренировки", pending)
        return True

    async def _diary_now(self, request: Request, argument: str) -> Reply:
        """
        Последние записи дневника и кнопка новой записи
        """
        return await self._screens.diary()

    async def _plans(self, request: Request, argument: str) -> Reply:
        """
        Разделы планов развития с кнопками добавления пункта
        """
        return await self._screens.plans()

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
        return "Отменено"

    async def _photo_to_diary(self, request: Request, callback: Callback) -> None:
        """
        Положить в дневник фото, присланное без цели
        """
        reply = await self._flow.photo_to_diary(request.token, request.chat_id)
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _photo_to_museum(self, request: Request, callback: Callback) -> None:
        """
        Положить в музей фото, присланное без цели
        """
        reply = await self._flow.photo_to_museum(request.token, request.chat_id)
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _museum_now(self, request: Request, argument: str) -> None:
        """
        Работа дня картинкой с кнопками «Другая работа», «В зал» и «Работа»
        """
        await self._museum.daily(request.token, request.chat_id)

    async def _show_artwork(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать карточку работы
        """
        return await self._museum.open(request.token, request.chat_id, unpack_id(callback.arg(0)))

    async def _another_artwork(self, request: Request, callback: Callback) -> None:
        """
        Прислать случайную работу вместо показанной
        """
        await self._museum.another(request.token, request.chat_id, unpack_id(callback.arg(0)))

    async def _artwork_halls(self, request: Request, callback: Callback) -> str | None:
        """
        Предложить залы для работы
        """
        work_id = unpack_id(callback.arg(0))
        return await self._museum.halls(request.token, request.chat_id, work_id)

    async def _hang_artwork(self, request: Request, callback: Callback) -> str:
        """
        Повесить работу в выбранный зал
        """
        work_id, hall_id = unpack_id(callback.arg(0)), unpack_id(callback.arg(1))
        return await self._museum.hang(request.token, request.incoming.chat, work_id, hall_id)

    async def _care_now(self, request: Request, argument: str) -> Reply:
        """
        Уход за кожей и приёмы лекарств на сегодня с кнопками отметки
        """
        return await self._care.day()

    async def _recipes_now(self, request: Request, argument: str) -> Reply:
        """
        Рецепты кнопками
        """
        return await self._care.recipes()

    async def _posts_now(self, request: Request, argument: str) -> Reply:
        """
        Заготовки и публикации в работе кнопками
        """
        return await self._posts.recent()

    async def _show_posts(self, request: Request, callback: Callback) -> None:
        """
        Прислать список публикаций
        """
        await self._messenger.send(request.token, request.chat_id, await self._posts.recent())

    async def _show_post(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать карточку публикации с кнопками картинки и цитаты
        """
        reply = await self._posts.card(unpack_id(callback.arg(0)))
        if reply is None:
            return POST_GONE
        await self._messenger.send(request.token, request.chat_id, reply)
        return None

    async def _show_care_day(self, request: Request, callback: Callback) -> None:
        """
        Показать другой день ухода в том же сообщении
        """
        reply = await self._care.day(unpack_day(callback.arg(0)))
        await self._messenger.edit(request.token, request.incoming.chat, reply)

    async def _mark_dose(self, request: Request, callback: Callback) -> str | None:
        """
        Отметить приём и перерисовать день; кнопка хранит нужное значение, а не «переключить»
        """
        medicine_id, taken = unpack_id(callback.arg(0)), callback.arg(2) == "1"
        day = unpack_day(callback.arg(3))
        refused = await self._care.mark(medicine_id, callback.arg(1), taken, day)
        if refused is not None:
            return refused
        await self._messenger.edit(request.token, request.incoming.chat, await self._care.day(day))
        return "Выпито" if taken else "Отметка снята"

    async def _show_recipes(self, request: Request, callback: Callback) -> None:
        """
        Прислать рецепты кнопками
        """
        await self._messenger.send(request.token, request.chat_id, await self._care.recipes())

    async def _show_recipe(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать карточку рецепта
        """
        reply = await self._care.recipe(unpack_id(callback.arg(0)))
        if reply is None:
            return RECIPE_GONE
        await self._messenger.send(request.token, request.chat_id, reply)
        return None

    async def _plan_recipe(self, request: Request, callback: Callback) -> str:
        """
        Поставить рецепт делом на сегодня
        """
        return await self._care.plan(unpack_id(callback.arg(0)))

    def _captures(self, text: str) -> bool:
        """
        Сохранит ли бот текст: есть «Входящие» или раздел по первому слову
        """
        return self._notes is not None or route(text)[0] in self._destinations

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
            note_id = await self._require_notes().create(rest, hashtags(rest))
            return places_reply(note_id, rest, key, handler, await handler.places())
        notes = self._require_notes()
        note_id = await notes.create(text, hashtags(text))
        if self._destinations:
            return choose_reply(note_id, text, self._destinations, NOTE_SAVED)
        note = await notes.note(note_id)
        return note_reply(note, NOTE_SAVED) if note is not None else Reply(NOTE_SAVED)

    async def _note_text(self, note_id: str) -> str | None:
        """
        Текст записи «Входящих» для раздела; None, если записи нет
        """
        note = await self._require_notes().note(note_id)
        return None if note is None else joined(note.get("title"), note.get("body"))

    def _handler(self, code: str) -> tuple[Destination, DestinationHandler]:
        """
        Раздел по коду кнопки; неизвестный код — устаревшая кнопка
        """
        return self._flow.handler(code)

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
        key, handler = self._handler(callback.arg(1))
        if (text := await self._note_text(note_id)) is None:
            return NOTE_GONE
        if handler.needs_place:
            reply = places_reply(note_id, text, key, handler, await handler.places())
            await self._messenger.edit(request.token, request.incoming.chat, reply)
            return None
        return await self._file(request, note_id, text, key, handler, None)

    async def _move_note_to_place(self, request: Request, callback: Callback) -> str | None:
        """
        Переложить запись «Входящих» в выбранный сервис планов или багов

        Старые кнопки без третьего аргумента вели в планы.
        """
        note_id, place_id = unpack_id(callback.arg(0)), unpack_place(callback.arg(1))
        code = callback.args[2] if len(callback.args) > 2 else Destination.ROADMAP.value
        key, handler = self._handler(code)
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
        await self._require_notes().delete(note_id)
        await self._messenger.edit(
            request.token, request.incoming.chat, saved_reply(key, handler, saved)
        )
        return "Готово"

    async def _undo(self, request: Request, callback: Callback) -> str | None:
        """
        «Не туда»: вернуть запись во «Входящие» и снова предложить разделы

        Запись сначала сохраняется во «Входящие» и только потом удаляется из раздела.
        """
        key, handler = self._handler(callback.arg(0))
        record_id = unpack_id(callback.arg(1))
        if (text := await handler.text_of(record_id, callback.args[2:])) is None:
            return RECORD_GONE
        if not text:
            # Фото в дневнике без подписи: во «Входящие» возвращать нечего
            await handler.remove(record_id)
            await self._messenger.edit(request.token, request.incoming.chat, Reply(RECORD_REMOVED))
            return RECORD_REMOVED
        note_id = await self._require_notes().create(text, hashtags(text))
        await handler.remove(record_id)
        reply = choose_reply(note_id, text, self._destinations, NOTE_RETURNED)
        await self._messenger.edit(request.token, request.incoming.chat, reply)
        return NOTE_RETURNED

    async def _recent_notes(self, request: Request, argument: str) -> Reply:
        """
        Последние изменённые заметки
        """
        notes = await self._require_notes().recent(NOTES_LIST_LIMIT)
        reply = notes_reply("Последние заметки", notes, "Заметок пока нет: просто напиши мне.")
        return self._screens.with_notes_add(reply)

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
        reply = goals_reply(await self._require_notes().goals(NOTES_LIST_LIMIT))
        return self._screens.with_goal_add(reply)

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
        await self._messenger.edit(
            request.token, request.incoming.chat, await self._screens.tracker()
        )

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
        return self._screens.with_day_add(day_reply(plan, day, self._zone), day)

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
