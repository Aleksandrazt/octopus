"""
Проверки бота Telegram: доступ, команды, кнопки, опрос и отправка из приложения
"""

import asyncio
import json
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from services.common.errors import IntegrationError
from services.common.secrets import SecretSourceUnavailable
from services.telegram.access import CredentialsBotSettings, allows, parse_user_ids
from services.telegram.bot import BotService
from services.telegram.callbacks import (
    Action,
    Callback,
    CallbackError,
    pack_day,
    pack_id,
    unpack_id,
)
from services.telegram.config import TelegramConfig
from services.telegram.contracts import (
    BotNotConfiguredError,
    BotSettings,
    Button,
    Chat,
    Download,
    Incoming,
    Reply,
    SectionUnavailableError,
    TelegramRejected,
    TelegramUnavailable,
)
from services.telegram.journal import BotJournal, EventKind
from services.telegram.media import UPLOAD_LIMIT
from services.telegram.notes_client import HttpNotes
from services.telegram.notes_views import hashtags, note_heading
from services.telegram.planner_client import HttpPlanner
from services.telegram.poller import RETRY_SECONDS, STARTUP_GRACE, BotPoller
from services.telegram.sections import Sections
from services.telegram.service import ShareService
from services.telegram.switch import BotSwitch
from services.telegram.telegram_client import TelegramBotApi
from services.telegram.text import MESSAGE_LIMIT, fit
from services.telegram.tracker_client import HttpTracker
from services.telegram.views import item_reply

pytestmark = pytest.mark.anyio

OWNER = 1001
STRANGER = 2002
TOKEN = "123:secret-token"
ZONE = ZoneInfo("Europe/Moscow")
NOW = datetime(2026, 12, 19, 9, 45, tzinfo=UTC)
TODAY = date(2026, 12, 17)
SETTINGS = BotSettings(TOKEN, frozenset({OWNER}))


def message(text: str, user: int = OWNER, chat: int | None = None, private: bool = True):
    """
    Входящее сообщение пользователя
    """
    return Incoming(1, user, user if chat is None else chat, private, text=text, message_id=5)


def press(data: str, user: int = OWNER) -> Incoming:
    """
    Нажатие кнопки под сообщением бота
    """
    return Incoming(2, user, user, True, callback_id="cb", callback_data=data, message_id=7)


@dataclass
class FakeMessenger:
    """
    Запоминает всё, что бот отправил
    """

    sent: list = field(default_factory=list)
    edited: list = field(default_factory=list)
    answers: list = field(default_factory=list)
    photos: list = field(default_factory=list)
    files: list = field(default_factory=list)

    async def send(self, token, chat_id, reply):
        self.sent.append((chat_id, reply))

    async def edit(self, token, chat, reply):
        self.edited.append((chat, reply))

    async def answer_callback(self, token, callback_id, text):
        self.answers.append(text)

    async def send_photos(self, token, chat_id, photos):
        self.photos.append((chat_id, list(photos)))

    async def send_file(self, token, chat_id, upload):
        self.files.append((chat_id, upload, upload.file.read()))

    async def download(self, token, file_id):
        return f"photo:{file_id}".encode(), "image/jpeg"


@dataclass
class FakePlanner:
    """
    План дня в памяти
    """

    items: dict = field(default_factory=dict)
    added: list = field(default_factory=list)

    async def day(self, day, tz):
        return {
            "items": [item for item in self.items.values() if item["day"] == day],
            "calendar": {
                "events": [
                    {
                        "title": "Встреча <важная>",
                        "all_day": False,
                        "start": "2026-12-17T07:00:00+00:00",
                        "end": "2026-12-17T08:00:00+00:00",
                        "location": None,
                    }
                ],
                "error": None,
            },
        }

    async def set_done(self, item_id, done):
        if item_id not in self.items:
            return False
        self.items[item_id]["done"] = done
        return True

    async def add_item(self, day, title, notes=None, source="manual", source_ref=None):
        self.added.append((day, title) if source == "manual" else (day, title, source, source_ref))
        item_id = str(uuid4())
        self.items[item_id] = {
            "id_": item_id,
            "day": day,
            "title": title,
            "notes": notes,
            "done": False,
            "source": source,
            "source_ref": source_ref,
        }
        return item_id

    async def delete_item(self, item_id):
        return self.items.pop(item_id, None) is not None


@dataclass
class FakeTracker:
    """
    Трекер в памяти
    """

    items: dict = field(default_factory=dict)
    files: dict = field(default_factory=dict)
    streamed: list = field(default_factory=list)

    async def in_progress(self):
        return list(self.items.values())

    async def item(self, item_id):
        return self.items.get(item_id)

    async def set_progress(self, item_id, progress):
        if item_id not in self.items:
            return False
        self.items[item_id]["progress"] = progress
        return True

    async def mark_listened(self, media_id):
        """
        Поставить закладку, как это делает трекер
        """
        for item in self.items.values():
            ids = [media["id_"] for media in item.get("media") or []]
            if media_id in ids:
                index = ids.index(media_id)
                item["last_listened_id"] = media_id
                item["next_listen_id"] = next(iter(ids[index + 1 :]), None)
                return True
        return False

    async def add(self, fields):
        item_id = str(uuid4())
        self.items[item_id] = {"id_": item_id, **fields}
        return item_id

    async def delete(self, item_id):
        return self.items.pop(item_id, None) is not None

    async def update(self, item_id, fields):
        if item_id not in self.items:
            return False
        self.items[item_id].update(fields)
        return True

    async def add_quote(self, item_id, text):
        if item_id not in self.items:
            return False
        self.items[item_id].setdefault("quotes", []).append({"text": text, "source": None})
        return True

    async def add_image(self, item_id, content, content_type, caption):
        if item_id not in self.items:
            return False
        image = {"id_": str(uuid4()), "caption": caption, "content": content}
        self.items[item_id].setdefault("images", []).append(image)
        return True

    async def image(self, image_id):
        return b"jpeg", "image/jpeg"

    @asynccontextmanager
    async def media(self, media_id, stream):
        self.streamed.append((media_id, stream))
        content = self.files[media_id]

        async def chunks():
            for start in range(0, len(content), 4):
                yield content[start : start + 4]

        yield Download("video/mp4" if stream else "application/pdf", chunks())


def series(**extra) -> dict:
    """
    Сериал в процессе с файлом серии
    """
    return {
        "id_": str(uuid4()),
        "kind": "series",
        "title": "Тьма",
        "status": "in_progress",
        "progress": 4,
        "progress_total": 10,
        "images": [{"id_": str(uuid4()), "caption": "кадр"}],
        "quotes": [{"text": "Начало — это конец", "source": None}],
        "media": [],
        **extra,
    }


@dataclass
class FakeNotes:
    """
    Заметки в памяти
    """

    notes: dict = field(default_factory=dict)
    drafted: list = field(default_factory=list)
    publications: bool = True

    async def create(self, body, tags, kind="note"):
        note_id = str(uuid4())
        self.notes[note_id] = {
            "id_": note_id,
            "kind": kind,
            "title": None,
            "body": body,
            "tags": list(tags),
            "day_plan": False,
            "publication_id": None,
            "steps": [],
        }
        return note_id

    async def note(self, note_id):
        return self.notes.get(note_id)

    async def delete(self, note_id):
        return self.notes.pop(note_id, None) is not None

    async def update(self, note_id, fields):
        if note_id not in self.notes:
            return False
        self.notes[note_id].update(fields)
        return True

    async def recent(self, limit):
        return list(self.notes.values())[::-1][:limit]

    async def search(self, text, limit):
        return [note for note in self.notes.values() if text in note["body"]][:limit]

    async def goals(self, limit):
        return [note for note in self.notes.values() if note["kind"] == "goal"][:limit]

    async def draft_post(self, note_id):
        if not self.publications:
            raise SectionUnavailableError("Публикации не подключены к заметкам")
        if note_id not in self.notes:
            return False
        self.drafted.append(note_id)
        self.notes[note_id]["publication_id"] = str(uuid4())
        return True


def bot(
    planner=None, tracker=None, journal=None, notes=None, destinations=None, **sections
) -> tuple[BotService, FakeMessenger]:
    """
    Бот с фальшивыми разделами и фиксированным «сегодня»
    """
    messenger = FakeMessenger()
    service = BotService(
        messenger,
        Sections(planner=planner, tracker=tracker, notes=notes, **sections),
        ZONE,
        clock=lambda zone: TODAY,
        journal=journal,
        destinations=destinations,
    )
    return service, messenger


@dataclass
class FakeSecrets:
    """
    Значения Credentials по ключу
    """

    values: dict

    async def get(self, key):
        return self.values.get(key)


@dataclass
class FixedSettings:
    """
    Настройки бота без Credentials
    """

    settings: BotSettings | None

    async def load(self):
        return self.settings


def test_user_ids_accept_only_positive_numbers():
    """
    В список допущенных попадают только числовые id людей
    """
    assert parse_user_ids(" 1001, 42\n@someone;-100500 abc ") == frozenset({1001, 42})
    assert parse_user_ids("") == frozenset()


async def test_settings_from_secret_values():
    """
    Токен и пользователи берутся из источника значений; без пользователей бот не настроен
    """
    keys = ("telegram.bot_token", "telegram.allowed_users")
    stored = CredentialsBotSettings(FakeSecrets({keys[0]: f" {TOKEN} ", keys[1]: "1001"}), *keys)
    assert await stored.load() == SETTINGS
    assert await CredentialsBotSettings(FakeSecrets({}), *keys).load() is None
    no_users = CredentialsBotSettings(FakeSecrets({keys[0]: TOKEN, keys[1]: "nobody"}), *keys)
    assert await no_users.load() is None
    assert "secret-token" not in repr(SETTINGS)


async def test_watch_url_from_credentials_only_when_it_is_http():
    """
    Адрес просмотра берётся из Credentials; не http(s) — как будто его нет
    """
    keys = ("telegram.bot_token", "telegram.allowed_users", "telegram.watch_url")
    values = {keys[0]: TOKEN, keys[1]: "1001", keys[2]: " http://192.168.1.10:8090/ "}
    loaded = await CredentialsBotSettings(FakeSecrets(values), *keys).load()
    assert loaded is not None and loaded.watch_url == "http://192.168.1.10:8090"
    values[keys[2]] = "javascript:alert(1)"
    loaded = await CredentialsBotSettings(FakeSecrets(values), *keys).load()
    assert loaded is not None and loaded.watch_url == ""


def bot_environment(monkeypatch, credentials_url: str) -> TelegramConfig:
    """
    Настройки бота с адресом Credentials и токеном, пользователями и адресом просмотра в окружении
    """
    monkeypatch.setenv("CREDENTIALS_URL", credentials_url)
    monkeypatch.setenv("CREDENTIALS_TOKEN", "telegram-token")
    for name in ("TELEGRAM_TOKEN_KEY", "TELEGRAM_USERS_KEY", "TELEGRAM_WATCH_URL_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.setenv("TELEGRAM_ALLOWED_USERS", "1001")
    monkeypatch.setenv("TELEGRAM_WATCH_URL", "http://192.168.1.10:8090/")
    return TelegramConfig.from_env({})


ENV_SETTINGS = BotSettings(TOKEN, frozenset({1001}), "http://192.168.1.10:8090")


async def test_settings_from_environment_without_credentials_url(monkeypatch):
    """
    Пустой CREDENTIALS_URL выключает Credentials: настройки бота берутся из окружения
    """
    from services.telegram.main import bot_settings

    def credentials(request: httpx.Request) -> httpx.Response:
        raise AssertionError("Credentials не должен вызываться")

    config = bot_environment(monkeypatch, "")
    assert config.credentials_token == ""
    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials)) as http:
        assert await bot_settings(http, config).load() == ENV_SETTINGS


async def test_settings_from_environment_when_credentials_is_down(monkeypatch):
    """
    Недоступный Credentials не выключает бота: настройки берутся из окружения
    """
    from services.telegram.main import bot_settings

    def credentials(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    config = bot_environment(monkeypatch, "http://credentials:8000")
    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials)) as http:
        assert await bot_settings(http, config).load() == ENV_SETTINGS


async def test_settings_prefer_credentials_records(monkeypatch):
    """
    Записи Credentials важнее окружения, а ключ без записи берётся из окружения
    """
    from services.telegram.main import bot_settings

    stored = {"telegram.bot_token": "stored-token", "telegram.allowed_users": "42"}

    def credentials(request: httpx.Request) -> httpx.Response:
        value = stored.get(request.url.path.rsplit("/", 1)[-1])
        if value is None:
            return httpx.Response(404)
        return httpx.Response(200, json={"value": value, "fields": {}})

    config = bot_environment(monkeypatch, "http://credentials:8000")
    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials)) as http:
        loaded = await bot_settings(http, config).load()
    assert loaded == BotSettings("stored-token", frozenset({42}), "http://192.168.1.10:8090")


def test_only_owner_in_private_chat_is_allowed():
    """
    Чужой пользователь, группа и чужой чат не проходят даже с id владельца
    """
    assert allows(SETTINGS, message("/today"))
    assert not allows(SETTINGS, message("/today", user=STRANGER))
    assert not allows(SETTINGS, message("/today", chat=-500, private=False))
    assert not allows(SETTINGS, message("/today", chat=STRANGER))
    assert not allows(SETTINGS, Incoming(3, None, None, False))


def test_callback_fits_telegram_limit_with_two_ids():
    """
    Кнопка файла с двумя идентификаторами помещается в 64 байта и читается обратно
    """
    item_id, media_id = str(uuid4()), str(uuid4())
    data = Callback(Action.MEDIA, (pack_id(item_id), pack_id(media_id))).pack()
    assert len(data.encode()) <= 64
    parsed = Callback.parse(data)
    assert [unpack_id(arg) for arg in parsed.args] == [item_id, media_id]
    with pytest.raises(CallbackError):
        Callback.parse("zz:1")
    with pytest.raises(CallbackError):
        unpack_id("not-an-id")


def test_long_text_is_cut_at_line_end():
    """
    Длинное сообщение обрезается по строке, не превышая лимит Telegram
    """
    text = "\n".join(f"<b>строка {index}</b>" for index in range(1000))
    cut = fit(text, MESSAGE_LIMIT)
    assert len(cut) <= MESSAGE_LIMIT and cut.endswith("</b>…")


async def test_stranger_gets_no_answer():
    """
    Бот молчит в ответ чужому человеку и не трогает разделы
    """
    planner = FakePlanner()
    service, messenger = bot(planner)
    await service.handle(SETTINGS, message("/add Взломать", user=STRANGER))
    await service.handle(SETTINGS, press(Callback(Action.DAY, (pack_day(TODAY),)).pack(), STRANGER))
    assert messenger.sent == messenger.edited == messenger.answers == []
    assert planner.added == []


async def test_today_shows_plan_with_done_buttons():
    """
    План дня: события в часовом поясе пользователя, дела и кнопки отметки
    """
    planner = FakePlanner()
    item_id = str(uuid4())
    planner.items[item_id] = {
        "id_": item_id,
        "day": TODAY,
        "title": "Позвонить <маме>",
        "start_time": "09:30:00",
        "end_time": None,
        "done": False,
    }
    service, messenger = bot(planner)
    await service.handle(SETTINGS, message("/today@octopus_bot"))
    chat, reply = messenger.sent[0]
    assert chat == OWNER
    assert "Четверг, 17 декабря" in reply.text
    assert "10:00–11:00 Встреча &lt;важная&gt;" in reply.text
    assert "⬜ 09:30 Позвонить &lt;маме&gt;" in reply.text
    done_button = reply.buttons[0][0]
    assert Callback.parse(done_button.data) == Callback(
        Action.DONE, (pack_id(item_id), "1", pack_day(TODAY))
    )

    await service.handle(SETTINGS, press(done_button.data))
    await service.handle(SETTINGS, press(done_button.data))
    assert planner.items[item_id]["done"] is True
    assert "✅" in messenger.edited[-1][1].text
    assert messenger.answers == ["Сделано", "Сделано"]


async def test_add_command_puts_item_into_today():
    """
    /add добавляет дело на сегодня, пустая команда подсказывает формат
    """
    planner = FakePlanner()
    service, messenger = bot(planner)
    await service.handle(SETTINGS, message("/add   Купить хлеб "))
    await service.handle(SETTINGS, message("/add"))
    assert planner.added == [(TODAY, "Купить хлеб")]
    assert "Купить хлеб" in messenger.sent[0][1].text
    assert "/add Купить хлеб" in messenger.sent[1][1].text


async def test_sections_without_address_answer_plainly():
    """
    Без адреса раздела бот объясняет, что раздел не подключён, а неизвестное — справка
    """
    service, messenger = bot()
    await service.handle(SETTINGS, message("/tracker"))
    await service.handle(SETTINGS, message("привет"))
    assert "Трекер не подключён" in messenger.sent[0][1].text
    assert "/help" in messenger.sent[1][1].text and "/today" not in messenger.sent[1][1].text


async def test_tracker_card_progress_quotes_and_frames():
    """
    Карточка из списка, «+1 серия» записывает значение, цитаты и кадры приходят отдельно
    """
    item = series()
    tracker = FakeTracker({item["id_"]: item})
    service, messenger = bot(tracker=tracker)
    await service.handle(SETTINGS, message("/tracker"))
    listing = messenger.sent[0][1]
    assert "Смотрю" in listing.text and "серия 4 из 10" in listing.text

    await service.handle(SETTINGS, press(listing.buttons[0][0].data))
    card = messenger.edited[-1][1]
    plus_one, quotes, frames = card.buttons[0]
    assert plus_one.text == "+1 серия"

    await service.handle(SETTINGS, press(plus_one.data))
    await service.handle(SETTINGS, press(plus_one.data))
    assert item["progress"] == 5

    await service.handle(SETTINGS, press(quotes.data))
    assert "«Начало — это конец»" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, press(frames.data))
    assert messenger.photos[0][1][0].caption == "кадр"


async def test_media_is_sent_as_video_or_refused_when_too_large():
    """
    Готовое видео уходит перепакованным MP4, файл больше 50 МБ не скачивается
    """
    small_id, big_id = str(uuid4()), str(uuid4())
    item = series(
        media=[
            {
                "id_": small_id,
                "kind": "video",
                "size": 10,
                "file_name": "s01e05.mkv",
                "season": 1,
                "episode": 5,
                "playback": "ready",
            },
            {"id_": big_id, "kind": "video", "size": UPLOAD_LIMIT + 1, "file_name": "big.mkv"},
        ]
    )
    tracker = FakeTracker({item["id_"]: item}, files={small_id: b"0123456789"})
    service, messenger = bot(tracker=tracker)
    card_buttons = [row[0] for row in item_reply(item).buttons[2:4]]

    await service.handle(SETTINGS, press(card_buttons[0].data))
    chat, upload, content = messenger.files[0]
    assert (chat, content, upload.video) == (OWNER, b"0123456789", True)
    assert tracker.streamed == [(small_id, True)]

    await service.handle(SETTINGS, press(card_buttons[1].data))
    assert "больше 50 МБ" in messenger.answers[-1]
    assert len(messenger.files) == 1


async def test_outdated_button_is_answered_not_crashed():
    """
    Непонятная кнопка и исчезнувшее дело дают короткий ответ
    """
    service, messenger = bot(FakePlanner())
    await service.handle(SETTINGS, press("zz"))
    gone = Callback(Action.DONE, (pack_id(uuid4()), "1", pack_day(TODAY))).pack()
    await service.handle(SETTINGS, press(gone))
    assert messenger.answers == ["Кнопка устарела, запроси данные заново", "Этого дела больше нет"]


def bot_api(handler) -> tuple[TelegramBotApi, httpx.AsyncClient]:
    """
    Клиент Bot API поверх фальшивого Telegram
    """
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return TelegramBotApi(http, "https://telegram.test", poll_seconds=1), http


async def test_bot_api_reads_updates_and_sends_buttons():
    """
    getUpdates разбирает сообщения и нажатия, sendMessage передаёт HTML и кнопки
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path.endswith("/getUpdates"):
            result = [
                {
                    "update_id": 10,
                    "message": {
                        "message_id": 1,
                        "from": {"id": OWNER},
                        "chat": {"id": OWNER, "type": "private"},
                        "text": "/today",
                    },
                },
                {
                    "update_id": 11,
                    "callback_query": {
                        "id": "q",
                        "from": {"id": OWNER},
                        "data": "tl",
                        "message": {"message_id": 3, "chat": {"id": OWNER, "type": "private"}},
                    },
                },
            ]
            return httpx.Response(200, json={"ok": True, "result": result})
        return httpx.Response(200, json={"ok": True, "result": {}})

    api, http = bot_api(handler)
    async with http:
        updates = await api.updates(TOKEN, 10)
        await api.send(TOKEN, OWNER, Reply("<b>x</b>", [[Button("Ок", "tl")]]))
    assert updates[0].text == "/today" and updates[0].private
    assert updates[1].callback_data == "tl" and updates[1].message_id == 3
    assert json.loads(seen[0].content)["offset"] == 10
    assert seen[0].url.path == f"/bot{TOKEN}/getUpdates"
    form = dict(httpx.QueryParams(seen[1].content.decode()))
    assert form["parse_mode"] == "HTML"
    assert json.loads(form["reply_markup"]) == {
        "inline_keyboard": [[{"text": "Ок", "callback_data": "tl"}]]
    }


async def test_bot_api_errors_hide_token():
    """
    Сбой связи и отказ Telegram не раскрывают токен; повторная правка не ошибка
    """

    def refused(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/editMessageText"):
            return httpx.Response(
                400, json={"ok": False, "description": "Bad Request: message is not modified"}
            )
        return httpx.Response(401, json={"ok": False, "description": "Unauthorized"})

    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot reach {request.url}")

    api, http = bot_api(refused)
    async with http:
        await api.edit(TOKEN, Chat(OWNER, 3), Reply("same"))
        with pytest.raises(IntegrationError) as rejected:
            await api.updates(TOKEN, None)
    assert "токен бота" in str(rejected.value) and TOKEN not in str(rejected.value)

    api, http = bot_api(broken)
    async with http:
        with pytest.raises(IntegrationError) as unreachable:
            await api.send(TOKEN, OWNER, Reply("x"))
    assert TOKEN not in str(unreachable.value)


@dataclass
class FakeUpdates:
    """
    Telegram, который отдаёт заготовленные события и запоминает offset
    """

    batches: list
    offsets: list = field(default_factory=list)
    confirmed: list = field(default_factory=list)
    commands: list = field(default_factory=list)

    async def updates(self, token, offset):
        self.offsets.append(offset)
        return self.batches.pop(0) if self.batches else []

    async def confirm(self, token, offset):
        self.confirmed.append(offset)

    async def set_commands(self, token, commands):
        self.commands.append(dict(commands))

    async def username(self, token):
        return "octopus_bot"


async def test_poller_waits_for_settings_and_survives_failed_event():
    """
    Без настроек опрос ждёт; событие, на котором бот упал, подтверждается и не мешает
    """
    settings = FixedSettings(None)
    api = FakeUpdates([[message("/today"), Incoming(4, OWNER, OWNER, True, text="/help")]])
    service, messenger = bot()  # без плана дня /today даёт понятный ответ

    class Exploding(BotService):
        async def handle(self, settings, incoming):
            if incoming.update_id == 1:
                raise RuntimeError("boom")
            await super().handle(settings, incoming)

    poller = BotPoller(
        settings,
        api,
        Exploding(messenger, Sections(), ZONE, clock=lambda zone: TODAY),
        retry_seconds=1,
        idle_seconds=2,
    )
    assert await poller.poll_once() == 2
    assert not poller.state.configured and "не настроен" in poller.state.error

    settings.settings = SETTINGS
    assert await poller.poll_once() == 0
    assert await poller.poll_once() == 0
    assert api.offsets == [None, 5]
    assert api.commands == [{"help": "Что умеет бот"}]
    assert poller.state.configured and poller.state.username == "octopus_bot"
    assert len(messenger.sent) == 1


async def test_share_sends_to_every_allowed_user_or_explains_setup():
    """
    Отправка из приложения уходит каждому допущенному; без настроек — понятная ошибка
    """
    messenger = FakeMessenger()
    item = series()
    tracker = FakeTracker({item["id_"]: item})
    two_users = FixedSettings(BotSettings(TOKEN, frozenset({OWNER, 3003})))
    share = ShareService(two_users, messenger, FakePlanner(), tracker)

    assert await share.send_text("Сборка <готова>") == 2
    assert messenger.sent[0][1].text == "Сборка &lt;готова&gt;"
    assert await share.share_day(TODAY, ZONE) == 2
    assert await share.share_tracker_item(item["id_"]) == 2
    assert len(messenger.photos) == 2
    assert all(row[0].text != "⬅️ Что сейчас" for row in messenger.sent[-1][1].buttons)
    assert await share.share_tracker_item(str(uuid4())) is None

    with pytest.raises(BotNotConfiguredError):
        await ShareService(FixedSettings(None), messenger, None, None).send_text("x")


async def test_api_status_and_validation(monkeypatch, tmp_path):
    """
    API отдаёт состояние бота и отклоняет пустой текст и неизвестный часовой пояс
    """
    from services.telegram.main import app

    for name in ("PLANNER_URL", "TRACKER_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_ALLOWED_USERS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CREDENTIALS_TOKEN", "")
    monkeypatch.setenv("CREDENTIALS_URL", "")
    monkeypatch.setenv("TELEGRAM_STATE_DIR", str(tmp_path))
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        status = await client.get("/telegram/status")
        empty = await client.post("/telegram/messages", json={"text": "  "})
        zone = await client.post("/telegram/share/day", json={"day": "2026-12-17", "tz": "Mars"})
        unconfigured = await client.post("/telegram/messages", json={"text": "привет"})
        journal = await client.get("/telegram/journal", params={"limit": 5})
        too_many = await client.get("/telegram/journal", params={"limit": 1000})
        health = await client.get("/health")
    assert status.status_code == 200 and status.json()["username"] is None
    assert empty.status_code == zone.status_code == 422
    assert unconfigured.status_code == 409
    assert unconfigured.json()["code"] == "telegram_not_configured"
    assert health.status_code == 200
    assert journal.status_code == 200 and isinstance(journal.json(), list)
    assert too_many.status_code == 422


async def test_api_switch_survives_restart(monkeypatch, tmp_path):
    """
    Выключенный через API бот остаётся выключенным после перезапуска, пока его не включат
    """
    from services.telegram.main import app

    for name in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_ALLOWED_USERS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CREDENTIALS_TOKEN", "")
    monkeypatch.setenv("CREDENTIALS_URL", "")
    monkeypatch.setenv("TELEGRAM_STATE_DIR", str(tmp_path / "state"))
    seen = []
    for enabled in (None, False, None, True, None):
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client,
        ):
            if enabled is None:
                answer = await client.get("/telegram/status")
            else:
                answer = await client.put("/telegram/polling", json={"enabled": enabled})
            seen.append(answer.json()["enabled"])
            assert (await client.get("/health")).status_code == 200
    assert seen == [True, False, False, True, True]


async def test_switched_off_bot_confirms_events_and_frees_telegram():
    """
    Выключение прерывает длинный опрос и подтверждает обработанное, включение опрашивает снова
    """

    @dataclass
    class LongPoll(FakeUpdates):
        waiting: asyncio.Event = field(default_factory=asyncio.Event)
        cancelled: int = 0

        async def updates(self, token, offset):
            if self.batches:
                return await super().updates(token, offset)
            self.offsets.append(offset)
            self.waiting.set()
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                self.cancelled += 1
                raise

    api = LongPoll([[message("/help")]])
    service, messenger = bot()
    switch = BotSwitch()
    journal = BotJournal()
    poller = BotPoller(FixedSettings(SETTINGS), api, service, journal=journal, switch=switch)
    task = asyncio.create_task(poller.run())
    try:
        async with asyncio.timeout(5):
            await api.waiting.wait()
            switch.turn(False)
            while not api.confirmed:
                await asyncio.sleep(0)
            assert api.cancelled == 1 and api.confirmed == [2]
            for _ in range(20):
                await asyncio.sleep(0)
            assert api.offsets == [None, 2]
            assert poller.state.configured and poller.state.username == "octopus_bot"

            api.waiting.clear()
            switch.turn(True)
            await api.waiting.wait()
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    assert api.offsets == [None, 2, None] and len(messenger.sent) == 1
    assert journal_texts(journal) == [
        "Бот подключён как @octopus_bot",
        "Бот выключен на этом компьютере",
        "Бот подключён как @octopus_bot",
    ]


async def test_bot_api_confirms_events_and_explains_second_receiver():
    """
    Подтверждение не ждёт новых событий; второй получатель назван прямо
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        if len(seen) == 1:
            return httpx.Response(200, json={"ok": True, "result": []})
        return httpx.Response(
            409,
            json={
                "ok": False,
                "description": "Conflict: terminated by other getUpdates request; "
                "make sure that only one bot instance is running",
            },
        )

    api, http = bot_api(handler)
    async with http:
        await api.confirm(TOKEN, 7)
        with pytest.raises(IntegrationError, match="на другом компьютере"):
            await api.updates(TOKEN, None)
    assert seen[0] == {"offset": 7, "limit": 1, "timeout": 0}


async def test_poller_keeps_running_after_unexpected_failure():
    """
    Непонятный ответ Telegram не останавливает опрос: следующий опрос снова идёт
    """

    @dataclass
    class BrokenOnce(FakeUpdates):
        failed: bool = False

        async def updates(self, token, offset):
            if not self.failed:
                self.failed = True
                raise KeyError("update_id")
            return await super().updates(token, offset)

    api = BrokenOnce([[message("/help")]])
    service, messenger = bot()
    poller = BotPoller(FixedSettings(SETTINGS), api, service, retry_seconds=3)

    assert await poller.poll_safely() == 3
    assert "Непредвиденная ошибка" in poller.state.error
    assert await poller.poll_safely() == 0
    assert poller.state.error is None and len(messenger.sent) == 1


def section_client(handler, kind):
    """
    Клиент раздела поверх фальшивого сервиса
    """
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return kind(http, "http://section.test/"), http


async def test_planner_client_requests_and_missing_item():
    """
    План дня: день с часовым поясом, отметка значением, новое дело; нет дела — False
    """
    item_id = str(uuid4())
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.method == "PATCH" and item_id not in request.url.path:
            return httpx.Response(404, json={"detail": "Дело не найдено"})
        if request.method == "GET":
            return httpx.Response(200, json={"items": [], "calendar": {}})
        if request.method == "DELETE" and item_id not in request.url.path:
            return httpx.Response(404, json={"detail": "Дело не найдено"})
        if request.method == "POST":
            return httpx.Response(201, json={"id": item_id, "created": True})
        return httpx.Response(200, json={"status": "ok"})

    planner, http = section_client(handler, HttpPlanner)
    async with http:
        assert await planner.day(TODAY, "Europe/Moscow") == {"items": [], "calendar": {}}
        assert await planner.set_done(item_id, True) is True
        assert await planner.set_done(str(uuid4()), False) is False
        assert await planner.add_item(TODAY, "Купить хлеб") == item_id
        await planner.add_item(TODAY, "Кроссовки", "до 10 тысяч")
        assert await planner.delete_item(item_id) is True
        assert await planner.delete_item(str(uuid4())) is False
    day, done, _, added, with_notes, deleted, _ = seen
    assert day.url.path == "/planner/days/2026-12-17"
    assert day.url.params["tz"] == "Europe/Moscow"
    assert (done.url.path, json.loads(done.content)) == (
        f"/planner/items/{item_id}",
        {"done": True},
    )
    assert json.loads(added.content) == {
        "day": "2026-12-17",
        "title": "Купить хлеб",
        "source": "manual",
    }
    assert json.loads(with_notes.content)["notes"] == "до 10 тысяч"
    assert (deleted.method, deleted.url.path) == ("DELETE", f"/planner/items/{item_id}")


async def test_planner_client_failure_is_section_error():
    """
    Ошибка и недоступность плана дня — ошибка раздела без адреса в тексте
    """

    def failing(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500)

    def unreachable(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot reach {request.url}")

    for handler in (failing, unreachable):
        planner, http = section_client(handler, HttpPlanner)
        async with http:
            with pytest.raises(SectionUnavailableError) as error:
                await planner.day(TODAY, "UTC")
        assert "section.test" not in str(error.value)


async def test_tracker_client_requests_progress_and_images():
    """
    Трекер: позиции в процессе, позиция, прогресс числом, кадр; нет позиции — None/False
    """
    item_id = str(uuid4())
    stored = {"id_": item_id, "title": "Тед Лассо"}
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if path == "/tracker/items":
            return httpx.Response(200, json={"items": [stored], "next_cursor": None})
        if path.startswith("/tracker/images/"):
            return httpx.Response(200, content=b"png", headers={"content-type": "image/png"})
        if item_id not in path:
            return httpx.Response(404, json={"detail": "Позиция не найдена"})
        return httpx.Response(200, json=stored if request.method == "GET" else {})

    tracker, http = section_client(handler, HttpTracker)
    async with http:
        assert await tracker.in_progress() == [stored]
        assert await tracker.item(item_id) == stored
        assert await tracker.item(str(uuid4())) is None
        assert await tracker.set_progress(item_id, 5) is True
        assert await tracker.set_progress(str(uuid4()), 5) is False
        assert await tracker.image("frame") == (b"png", "image/png")
    listing, _, _, progress, _, _ = seen
    assert listing.url.params["status"] == "in_progress"
    assert listing.url.params["sort_by"] == "updated_at"
    assert json.loads(progress.content) == {"progress": 5}


async def test_tracker_client_rejects_strange_listing():
    """
    Список без items — недоступный раздел, а не падение бота
    """
    tracker, http = section_client(lambda request: httpx.Response(200, json={}), HttpTracker)
    async with http:
        with pytest.raises(SectionUnavailableError):
            await tracker.in_progress()


async def test_malformed_section_answer_gets_reply_instead_of_silence():
    """
    Ответ раздела без нужных полей или не JSON — понятный ответ пользователю, а не падение
    обработки события
    """
    item_id = str(uuid4())

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/tracker/items":
            return httpx.Response(200, json={"items": [{"id_": item_id, "name": "без title"}]})
        if request.url.path.startswith("/planner/days/"):
            return httpx.Response(200, content=b"<html>proxy error</html>")
        return httpx.Response(200, json={"id_": item_id, "title": None})

    tracker, tracker_http = section_client(handler, HttpTracker)
    planner, planner_http = section_client(handler, HttpPlanner)
    service, messenger = bot(planner, tracker)
    async with tracker_http, planner_http:
        await service.handle(SETTINGS, message("/tracker"))
        await service.handle(SETTINGS, message("/today"))
        await service.handle(SETTINGS, press(Callback(Action.ITEM, (pack_id(item_id),)).pack()))
    assert [reply.text for _, reply in messenger.sent] == [
        "⚠️ Трекер прислал непонятный ответ",
        "⚠️ План дня прислал непонятный ответ",
    ]
    assert messenger.answers == ["⚠️ Трекер прислал непонятный ответ"]


async def test_tracker_client_streams_media_or_reports_failure():
    """
    Файл читается потоком с типом без параметров; отказ трекера и обрыв — ошибка раздела
    """
    media_id = str(uuid4())

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == f"/tracker/media/{media_id}/stream":
            return httpx.Response(
                200, content=b"0123456789", headers={"content-type": "video/mp4; codecs=avc1"}
            )
        if request.url.path.endswith("/content"):
            return httpx.Response(404, json={"detail": "Файл не найден"})
        raise httpx.ReadError("connection lost")

    tracker, http = section_client(handler, HttpTracker)
    async with http:
        async with tracker.media(media_id, stream=True) as download:
            content = b"".join([chunk async for chunk in download.chunks])
        assert (download.content_type, content) == ("video/mp4", b"0123456789")
        with pytest.raises(SectionUnavailableError, match="статус 404"):
            async with tracker.media(media_id, stream=False):
                pass
    broken, http = section_client(
        lambda request: (_ for _ in ()).throw(httpx.ReadError("lost")), HttpTracker
    )
    async with http:
        with pytest.raises(SectionUnavailableError, match="недоступен"):
            async with broken.media(media_id, stream=True):
                pass


async def test_start_greets_with_commands_and_menu_buttons_work():
    """
    /start присылает список команд и меню под полем ввода; кнопка меню — та же команда
    """
    planner = FakePlanner()
    service, messenger = bot(planner)
    await service.handle(SETTINGS, message("/start"))
    greeting = messenger.sent[0][1]
    assert "Привет" in greeting.text and "/today" in greeting.text and "/add" in greeting.text
    assert [list(row) for row in greeting.menu] == [["📅 План дня"], ["❓ Помощь"]]
    assert greeting.buttons == ()

    await service.handle(SETTINGS, message("📆 Завтра"))
    assert "Пятница, 18 декабря" in messenger.sent[1][1].text
    await service.handle(SETTINGS, message("❓ Помощь"))
    assert messenger.sent[2][1].menu


async def test_commands_and_help_list_only_connected_sections():
    """
    Меню команд Telegram и справка перечисляют команды подключённых разделов и справку
    """
    service, messenger = bot(FakePlanner(), notes=FakeNotes())
    assert list(service.commands) == ["today", "tomorrow", "notes", "add", "find", "goals", "help"]
    await service.handle(SETTINGS, message("/help"))
    text = messenger.sent[0][1].text
    assert "/today" in text and "/goals" in text
    assert "/tracker" not in text and "/gym" not in text and "/museum" not in text
    assert [list(row) for row in messenger.sent[0][1].menu] == [
        ["📅 План дня", "📝 Заметки"],
        ["❓ Помощь"],
    ]

    api = FakeUpdates([])
    poller = BotPoller(FixedSettings(SETTINGS), api, service)
    await poller.poll_once()
    assert api.commands == [dict(service.commands)]


async def test_day_and_tracker_link_to_each_other():
    """
    Под днём есть переход в трекер, под списком трекера — к плану на сегодня
    """
    item = series()
    service, messenger = bot(FakePlanner(), FakeTracker({item["id_"]: item}))
    await service.handle(SETTINGS, message("/today"))
    to_tracker = messenger.sent[0][1].buttons[-1][0]
    assert Callback.parse(to_tracker.data).action == Action.TRACKER

    await service.handle(SETTINGS, press(to_tracker.data))
    to_plan = messenger.edited[-1][1].buttons[-1][0]
    assert Callback.parse(to_plan.data) == Callback(Action.DAY, (pack_day(TODAY),))
    await service.handle(SETTINGS, press(to_plan.data))
    assert "Четверг, 17 декабря" in messenger.edited[-1][1].text


async def test_menu_keyboard_in_bot_api_format():
    """
    Меню уходит постоянной клавиатурой под полем ввода
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "result": {}})

    api, http = bot_api(handler)
    async with http:
        await api.send(TOKEN, OWNER, Reply("меню", menu=(("📅 Сегодня",),)))
    markup = json.loads(dict(httpx.QueryParams(seen[0].content.decode()))["reply_markup"])
    assert markup == {
        "keyboard": [[{"text": "📅 Сегодня"}]],
        "resize_keyboard": True,
        "is_persistent": True,
    }


async def test_journal_records_bot_work_without_strangers_text():
    """
    Журнал: команды, кнопки, ошибки разделов и чужие — без текста чужого сообщения
    """
    journal = BotJournal(size=10)
    service, messenger = bot(FakePlanner(), journal=journal)
    await service.handle(SETTINGS, message("/today"))
    await service.handle(SETTINGS, message("/tracker"))
    await service.handle(SETTINGS, message("мой пароль 123", user=STRANGER))
    await service.handle(SETTINGS, press("zz"))
    await service.handle(SETTINGS, press(Callback(Action.DAY, (pack_day(TODAY),)).pack()))

    entries = [(entry.kind, entry.text) for entry in reversed(journal.latest(10))]
    assert entries == [
        (EventKind.COMMAND, "Команда /today"),
        (EventKind.ERROR, "Команда /tracker: Трекер не подключён к боту"),
        (EventKind.IGNORED, f"Пользователь {STRANGER} в личном чате: проигнорирован"),
        (EventKind.ERROR, "Кнопка «устаревшая»: Кнопка устарела, запроси данные заново"),
        (EventKind.BUTTON, "Кнопка «день»"),
    ]
    assert all("пароль" not in text for _, text in entries)


def test_journal_keeps_latest_entries_newest_first():
    """
    Старые события вытесняются, свежие идут первыми
    """
    journal = BotJournal(size=2)
    for index in range(3):
        journal.record(EventKind.COMMAND, str(index))
    assert [entry.text for entry in journal.latest(5)] == ["2", "1"]


@dataclass
class FlakyUpdates(FakeUpdates):
    """
    Telegram, который первые несколько опросов недоступен
    """

    failures: int = 0

    async def updates(self, token, offset):
        if self.failures:
            self.failures -= 1
            raise TelegramUnavailable("Telegram недоступен")
        return await super().updates(token, offset)


def journal_texts(journal: BotJournal) -> list[str]:
    """
    Тексты журнала бота по порядку записи
    """
    return [entry.text for entry in reversed(journal.latest(10))]


async def test_poller_journals_lasting_failure_once_and_recovery():
    """
    Устойчивый сбой пишется в журнал один раз, повторы — нет, потом восстановление
    """
    moments = [NOW]
    journal = BotJournal()
    service, _ = bot()
    poller = BotPoller(
        FixedSettings(SETTINGS),
        FlakyUpdates([], failures=4),
        service,
        journal=journal,
        now=lambda: moments[-1],
    )
    # Окно запуска прошло, опрос раз в полминуты: сбой длится дольше окна недоступности
    for attempt in range(5):
        moments.append(NOW + STARTUP_GRACE + timedelta(seconds=30 * attempt))
        await poller.poll_safely()
    assert journal_texts(journal) == [
        "Бот подключён как @octopus_bot",
        "Telegram недоступен",
        "Связь с Telegram восстановлена",
    ]


async def test_poller_does_not_journal_short_outage():
    """
    Короткая недоступность Telegram проходит сама и в журнал ошибок не попадает
    """
    journal = BotJournal()
    service, _ = bot()
    poller = BotPoller(
        FixedSettings(SETTINGS), FlakyUpdates([], failures=2), service, journal=journal
    )
    for _ in range(2):
        await poller.poll_safely()
    assert poller.state.error == "Telegram недоступен"
    await poller.poll_safely()
    assert poller.state.error is None
    assert journal_texts(journal) == ["Бот подключён как @octopus_bot"]


@dataclass
class StartingCredentials:
    """
    Credentials, который отвечает только после нескольких попыток
    """

    attempts: int

    async def load(self):
        if self.attempts:
            self.attempts -= 1
            raise SecretSourceUnavailable("Credentials недоступен")
        return SETTINGS


async def test_poller_waits_for_credentials_on_cold_start():
    """
    При холодном старте Credentials ждёт Postgres: минута без связи — не ошибка журнала
    """
    moments = [NOW]
    journal = BotJournal()
    service, _ = bot()
    poller = BotPoller(
        StartingCredentials(attempts=13),
        FakeUpdates([]),
        service,
        journal=journal,
        now=lambda: moments[-1],
    )
    for second in range(0, 65, 5):
        moments.append(NOW + timedelta(seconds=second))
        assert await poller.poll_safely() == RETRY_SECONDS
    assert poller.state.error == "Credentials недоступен"
    await poller.poll_safely()
    assert [entry.kind for entry in journal.latest(10)] == [EventKind.CONNECTED]


async def test_poller_reports_credentials_missing_after_startup_grace():
    """
    Если Credentials так и не поднялся за окно запуска, сбой попадает в журнал
    """
    moments = [NOW]
    journal = BotJournal()
    service, _ = bot()
    poller = BotPoller(
        StartingCredentials(attempts=100),
        FakeUpdates([]),
        service,
        journal=journal,
        now=lambda: moments[-1],
    )
    for moment in (timedelta(seconds=1), STARTUP_GRACE - timedelta(seconds=1)):
        moments.append(NOW + moment)
        await poller.poll_safely()
    assert journal_texts(journal) == []
    # Окно запуска прошло, а сбой длится уже две минуты: это не подъём стенда
    moments.append(NOW + STARTUP_GRACE + timedelta(seconds=1))
    await poller.poll_safely()
    assert journal_texts(journal) == ["Credentials недоступен"]


@dataclass
class RestartingCredentials:
    """
    Credentials, который перестаёт отвечать на заданное число опросов, пока ждёт Postgres
    """

    outage: int
    calls: int = 0

    async def load(self):
        self.calls += 1
        if 1 < self.calls <= 1 + self.outage:
            raise SecretSourceUnavailable("Credentials временно не отвечает")
        return SETTINGS


async def test_poller_does_not_journal_postgres_restart_after_connection():
    """
    Postgres перезапускается полминуты, Credentials не отвечает — у работающего бота это
    временный сбой, а не ошибка журнала
    """
    moments = [NOW]
    journal = BotJournal()
    service, _ = bot()
    poller = BotPoller(
        RestartingCredentials(outage=6),
        FakeUpdates([]),
        service,
        journal=journal,
        now=lambda: moments[-1],
    )
    for attempt in range(8):
        moments.append(NOW + STARTUP_GRACE + timedelta(seconds=RETRY_SECONDS * attempt))
        await poller.poll_safely()
    assert poller.state.error is None
    assert [entry.kind for entry in journal.latest(10)] == [EventKind.CONNECTED]


async def test_share_is_journaled_with_failures():
    """
    Отправка из приложения и её сбой видны в журнале
    """

    class Refusing(FakeMessenger):
        async def send(self, token, chat_id, reply):
            raise TelegramRejected("Telegram отказал")

    journal = BotJournal()
    settings = FixedSettings(SETTINGS)
    await ShareService(settings, FakeMessenger(), None, None, journal).send_text("Сборка готова")
    with pytest.raises(IntegrationError):
        await ShareService(settings, Refusing(), None, None, journal).send_text("ещё")
    assert [(entry.kind, entry.text) for entry in reversed(journal.latest(5))] == [
        (EventKind.SHARED, "Из приложения: Сообщение: Сборка готова"),
        (EventKind.ERROR, "Из приложения не ушло: Сообщение: ещё. Telegram отказал"),
    ]


def test_hashtags_become_tags():
    """
    #слова текста — теги в нижнем регистре без повторов; решётка внутри слова не тег
    """
    text = "Идея #Пост про #осьминогов и #пост ещё раз, a#b не тег, #план-2027"
    assert hashtags(text) == ["пост", "осьминогов", "план-2027"]
    assert hashtags("без тегов") == []


def button_with(reply: Reply, text: str) -> Button:
    """
    Кнопка сообщения по началу подписи
    """
    return next(b for row in reply.buttons for b in row if b.text.startswith(text))


async def test_plain_text_is_saved_to_inbox_with_buttons():
    """
    Текст без команды сохраняется заметкой с тегами, а в журнал попадает без текста
    """
    notes, journal = FakeNotes(), BotJournal(size=10)
    service, messenger = bot(notes=notes, journal=journal)
    await service.handle(SETTINGS, message("Снять видео <про> осьминога #Идеи"))
    (note,) = notes.notes.values()
    assert note["body"] == "Снять видео <про> осьминога #Идеи" and note["tags"] == ["идеи"]
    reply = messenger.sent[0][1]
    assert "Сохранено во «Входящие»" in reply.text
    assert "Снять видео &lt;про&gt; осьминога" in reply.text and "#идеи" in reply.text
    assert [b.text for row in reply.buttons for b in row] == [
        "📌 В план дня",
        "💡 Идея",
        "🎯 Цель",
        "📂 В раздел",
        "✍️ Заготовка поста",
        "↩️ Последние заметки",
    ]
    assert [entry.text for entry in journal.latest(10)] == ["Быстрая запись"]


async def test_note_buttons_change_note_and_redraw_card():
    """
    Кнопки ставят отметку плана дня значением, меняют вид, создают заготовку поста
    и перерисовывают карточку; исчезнувшая заметка отвечает понятно
    """
    notes = FakeNotes()
    service, messenger = bot(notes=notes)
    await service.handle(SETTINGS, message("Пробежать полумарафон"))
    card = messenger.sent[0][1]
    (note_id,) = notes.notes

    day_plan = button_with(card, "📌").data
    await service.handle(SETTINGS, press(day_plan))
    await service.handle(SETTINGS, press(day_plan))
    assert notes.notes[note_id]["day_plan"] is True
    assert "📌 в плане дня" in messenger.edited[-1][1].text
    assert button_with(messenger.edited[-1][1], "📌").text == "📌 В плане дня"

    await service.handle(SETTINGS, press(button_with(card, "🎯").data))
    assert notes.notes[note_id]["kind"] == "goal"
    assert messenger.edited[-1][1].text.startswith("🎯 Цель")

    await service.handle(SETTINGS, press(button_with(card, "✍️").data))
    assert notes.drafted == [note_id]
    assert "✍️ есть заготовка поста" in messenger.edited[-1][1].text
    assert messenger.answers == [
        "Будет в подсказках плана дня",
        "Будет в подсказках плана дня",
        "Теперь это цель",
        "Заготовка поста готова в разделе «Публикации»",
    ]

    notes.publications = False
    await service.handle(SETTINGS, press(button_with(card, "✍️").data))
    assert messenger.answers[-1] == "⚠️ Публикации не подключены к заметкам"

    del notes.notes[note_id]
    await service.handle(SETTINGS, press(day_plan))
    assert messenger.answers[-1] == "Этой заметки больше нет"
    forged = Callback(Action.NOTE_KIND, (pack_id(note_id), "secret")).pack()
    await service.handle(SETTINGS, press(forged))
    assert messenger.answers[-1] == "Кнопка устарела, запроси данные заново"


async def test_notes_find_and_goals_commands():
    """
    /notes и кнопка меню показывают последние заметки, /find ищет, /goals — цели с шагами
    """
    notes = FakeNotes()
    service, messenger = bot(notes=notes)
    await service.handle(SETTINGS, message("📝 Заметки"))
    assert "Заметок пока нет" in messenger.sent[-1][1].text

    await service.handle(SETTINGS, message("Купить краски"))
    await service.handle(SETTINGS, message("Выучить испанский"))
    goal_id = next(i for i, n in notes.notes.items() if n["body"] == "Выучить испанский")
    notes.notes[goal_id].update(
        kind="goal",
        steps=[{"text": "Учебник", "done": True}, {"text": "Курсы", "done": False}],
    )

    await service.handle(SETTINGS, message("/notes"))
    listing = messenger.sent[-1][1]
    assert [b.text for row in listing.buttons for b in row] == [
        "🎯 Выучить испанский",
        "📝 Купить краски",
        "➕ 📝 Заметка",
    ]
    await service.handle(SETTINGS, press(listing.buttons[0][0].data))
    opened = messenger.edited[-1][1]
    assert "✅ Учебник" in opened.text and "⬜ Курсы" in opened.text
    await service.handle(SETTINGS, press(button_with(opened, "↩️").data))
    assert "Последние заметки" in messenger.edited[-1][1].text

    await service.handle(SETTINGS, message("/find"))
    assert "/find осьминог" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, message("/find краски"))
    found = messenger.sent[-1][1]
    assert "Найдено: краски" in found.text
    assert [b.text for row in found.buttons for b in row] == ["📝 Купить краски"]
    await service.handle(SETTINGS, message("/find нет-такого"))
    assert "Ничего не нашлось" in messenger.sent[-1][1].text

    await service.handle(SETTINGS, message("/goals"))
    goals = messenger.sent[-1][1]
    assert "🎯 Выучить испанский · 1/2" in goals.text


async def test_notes_without_address_answer_plainly():
    """
    Без адреса заметок команды объясняют это, а обычный текст по-прежнему даёт справку
    """
    service, messenger = bot()
    await service.handle(SETTINGS, message("/notes"))
    await service.handle(SETTINGS, message("просто текст"))
    assert "Заметки не подключены" in messenger.sent[0][1].text
    assert "/help" in messenger.sent[1][1].text and "/notes" not in messenger.sent[1][1].text


async def test_notes_client_requests_and_errors():
    """
    Заметки: новая запись с тегами, отметки, списки с фильтрами, заготовка поста;
    нет записи — None или False, выключенные публикации — понятная ошибка
    """
    note_id = str(uuid4())
    stored = {"id_": note_id, "kind": "note"}
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if path == "/notes/items/bulk-delete":
            return httpx.Response(200, json={"deleted": 1})
        if note_id not in path and path != "/notes/items":
            return httpx.Response(404, json={"detail": "Запись не найдена"})
        if path.endswith("/publication-draft"):
            return httpx.Response(503, json={"detail": "Публикации не подключены к заметкам"})
        if request.method == "POST":
            return httpx.Response(201, json={"id": note_id})
        if request.method == "GET" and path == "/notes/items":
            return httpx.Response(200, json={"items": [stored], "next_cursor": None})
        return httpx.Response(200, json=stored)

    notes, http = section_client(handler, HttpNotes)
    async with http:
        assert await notes.create("Текст #тег", ["тег"]) == note_id
        assert await notes.note(note_id) == stored
        assert await notes.note(str(uuid4())) is None
        assert await notes.update(note_id, {"day_plan": True}) is True
        assert await notes.update(str(uuid4()), {"day_plan": True}) is False
        assert await notes.recent(10) == [stored]
        await notes.search("осьминог", 10)
        await notes.goals(10)
        with pytest.raises(SectionUnavailableError, match="Публикации не подключены"):
            await notes.draft_post(note_id)
        assert await notes.draft_post(str(uuid4())) is False
        await notes.create("Идея", [], "idea")
        await notes.delete(note_id)
    created = seen[0]
    assert json.loads(created.content) == {"body": "Текст #тег", "tags": ["тег"], "kind": "note"}
    assert json.loads(seen[-2].content)["kind"] == "idea"
    assert (seen[-1].url.path, json.loads(seen[-1].content)) == (
        "/notes/items/bulk-delete",
        [note_id],
    )
    assert json.loads(seen[3].content) == {"day_plan": True}
    recent, search, goals = seen[5:8]
    assert recent.url.params["sort_by"] == "updated_at" and recent.url.params["limit"] == "10"
    assert search.url.params["search"] == "осьминог"
    assert (goals.url.params["kind"], goals.url.params["goal_status"]) == ("goal", "active")


def test_note_heading_drops_trailing_hashtags():
    """
    Название записи в боте — как в сервисе заметок: без #тегов в конце первой строки
    """
    assert note_heading({"title": None, "body": "Пробежать полумарафон #спорт"}) == (
        "Пробежать полумарафон"
    )
    assert note_heading({"title": None, "body": "#идея"}) == "#идея"
    assert note_heading({"title": "Свой #заголовок", "body": "x"}) == "Свой #заголовок"
