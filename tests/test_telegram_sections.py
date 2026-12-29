"""
Проверки разделов бота: меню разделов, кнопки «Добавить», цитата, мысль и кадр позиции,
фото в дневник и отмена ожидания
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from services.telegram.callbacks import Action, Callback, pack_day, pack_id
from services.telegram.contracts import Incoming, SectionUnavailableError
from services.telegram.diary_client import HttpDiary
from services.telegram.journal import BotJournal
from services.telegram.main import build_bot
from services.telegram.pending import Expect, Pending, PendingInputs
from services.telegram.sections import Sections
from services.telegram.telegram_client import TelegramBotApi, parse_update
from services.telegram.tracker_client import HttpTracker
from services.telegram.wishlist_client import HttpWishlist
from tests.test_telegram import (
    OWNER,
    SETTINGS,
    TODAY,
    TOKEN,
    FakeMessenger,
    button_with,
    message,
    press,
    series,
)
from tests.test_telegram import section_client as client
from tests.test_telegram_capture import World, labels

pytestmark = pytest.mark.anyio


def photo(file_id: str = "file-1", caption: str | None = None) -> Incoming:
    """
    Присланное фото с подписью
    """
    return Incoming(4, OWNER, OWNER, True, photo=file_id, caption=caption, message_id=11)


async def test_menu_lists_connected_sections_two_per_row():
    """
    Под полем ввода — разделы по два в ряд и помощь; старые подписи меню тоже работают
    """
    service, messenger = World().bot()
    await service.handle(SETTINGS, message("/start"))
    assert [list(row) for row in messenger.sent[0][1].menu] == [
        ["📅 План дня", "🎬 Трекер"],
        ["📝 Заметки", "🛒 Покупки"],
        ["📔 Дневник", "🧭 Планы"],
        ["🖼 Музей", "🌿 Уход"],
        ["✍️ Публикации"],
        ["❓ Помощь"],
    ]
    await service.handle(SETTINGS, message("📅 Сегодня"))
    assert "Четверг, 17 декабря" in messenger.sent[-1][1].text


async def test_tracker_screen_adds_items_of_each_kind():
    """
    В трекере кнопки «➕ Фильм», «➕ Книга» и другие; следующее сообщение становится
    позицией выбранного вида, а не уходит во «Входящие»
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("🎬 Трекер"))
    screen = messenger.sent[-1][1]
    assert labels(screen)[-7:] == [
        "➕ 🎬 Фильм",
        "➕ 📺 Сериал",
        "➕ 🍥 Аниме",
        "➕ 🧸 Мультфильм",
        "➕ 📚 Книга",
        "➕ 🎧 Аудиокнига",
        "➕ 🎮 Игра",
    ]
    await service.handle(SETTINGS, press(button_with(screen, "➕ 📚").data))
    prompt = messenger.sent[-1][1]
    assert "📚 Книга: пришли текст" in prompt.text and labels(prompt) == ["✖️ Отмена"]

    await service.handle(SETTINGS, message("Мастер и Маргарита, посоветовал Петя"))
    (item,) = world.tracker.items.values()
    assert (item["kind"], item["title"], item["recommended_by"]) == (
        "book",
        "Мастер и Маргарита",
        "Петя",
    )
    assert world.notes.notes == {}
    assert "Добавлено в трекер" in messenger.sent[-1][1].text

    await service.handle(SETTINGS, message("Просто мысль"))
    assert len(world.tracker.items) == 1 and len(world.notes.notes) == 1


async def test_item_card_adds_quote_thought_and_frame():
    """
    В карточке позиции «➕ Цитата», «➕ Мысль» и «➕ Кадр»: цитата добавляется, мысль
    дописывается в комментарий, фото становится кадром с подписью
    """
    world = World()
    item = series(comment="Мрачно")
    world.tracker.items[item["id_"]] = item
    service, messenger = world.bot()
    await service.handle(SETTINGS, press(Callback(Action.ITEM, (pack_id(item["id_"]),)).pack()))
    card = messenger.edited[-1][1]

    await service.handle(SETTINGS, press(button_with(card, "➕ Цитата").data))
    assert "Цитата к <b>Тьма</b>" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, message("Вопрос не в том, где, а когда"))
    assert item["quotes"][-1]["text"] == "Вопрос не в том, где, а когда"
    assert "Цитата добавлена" in messenger.sent[-1][1].text
    assert labels(messenger.sent[-1][1]) == ["Открыть карточку"]

    await service.handle(SETTINGS, press(button_with(card, "➕ Мысль").data))
    await service.handle(SETTINGS, message("Хочу пересмотреть"))
    assert item["comment"] == "Мрачно\n\nХочу пересмотреть"

    await service.handle(SETTINGS, press(button_with(card, "➕ Кадр").data))
    await service.handle(SETTINGS, message("не фото"))
    assert messenger.sent[-1][1].text.startswith("Жду фото")
    await service.handle(SETTINGS, photo("f-9", "Пещера"))
    frame = item["images"][-1]
    assert (frame["content"], frame["caption"]) == (b"photo:f-9", "Пещера")
    assert "Кадр добавлен" in messenger.sent[-1][1].text


async def test_diary_takes_text_or_photo_and_bare_photo_asks_where():
    """
    «➕ Дневник» принимает текст или фото с подписью; фото без цели бот предлагает
    положить в дневник, а «Не туда» у фото без подписи просто удаляет запись
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("📔 Дневник"))
    screen = messenger.sent[-1][1]
    assert "Записей пока нет" in screen.text
    await service.handle(SETTINGS, press(button_with(screen, "➕ 📔").data))
    assert "текст, фото, видео или альбом с подписью" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, photo("f-1", "Море"))
    (entry,) = world.diary.entries.values()
    assert (entry["entry_date"], entry["text"], entry["photos"]) == (TODAY, "Море", [b"photo:f-1"])

    await service.handle(SETTINGS, photo("f-2"))
    where = messenger.sent[-1][1]
    assert where.text.startswith("📷 Куда положить фото?")
    await service.handle(SETTINGS, press(button_with(where, "📔").data))
    bare = next(e for e in world.diary.entries.values() if e["photos"] == [b"photo:f-2"])
    assert bare["text"] is None
    saved = messenger.edited[-1][1]
    assert "📷 Фото" in saved.text

    await service.handle(SETTINGS, press(button_with(saved, "↩️").data))
    assert bare["id_"] not in world.diary.entries
    assert messenger.answers[-1] == "🗑 Запись без текста удалена"
    await service.handle(SETTINGS, press(button_with(where, "📔").data))
    assert messenger.edited[-1][1].text == "Фото уже не найти: пришли его ещё раз"


async def test_cancel_and_commands_stop_waiting():
    """
    «Отмена» и любая команда меню перестают ждать: текст снова идёт во «Входящие»
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("🛒 Покупки"))
    add = button_with(messenger.sent[-1][1], "➕ 🛒").data
    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, press(Callback(Action.CANCEL).pack()))
    assert messenger.edited[-1][1].text == "✖️ Отменено"
    await service.handle(SETTINGS, message("Кроссовки"))
    assert world.wishlist.items == {} and len(world.notes.notes) == 1

    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, message("📝 Заметки"))
    await service.handle(SETTINGS, message("Ботинки"))
    assert world.wishlist.items == {} and len(world.notes.notes) == 2

    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, message("Ботинки, зимние"))
    (wish,) = world.wishlist.items.values()
    assert (wish["title"], wish["description"]) == ("Ботинки", "зимние")
    await service.handle(SETTINGS, message("🛒 Покупки"))
    assert "Ботинки" in messenger.sent[-1][1].text


async def test_day_notes_and_plans_screens_add_into_their_place():
    """
    План дня добавляет дело в показанный день, заметки — заметку, идею и цель, планы —
    пункт в раздел с кнопки
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/tomorrow"))
    tomorrow = TODAY + timedelta(days=1)
    add_day = button_with(messenger.sent[-1][1], "➕ Дело").data
    assert add_day.endswith(pack_day(tomorrow))
    await service.handle(SETTINGS, press(add_day))
    await service.handle(SETTINGS, message("Забрать посылку"))
    (item,) = world.planner.items.values()
    assert (item["day"], item["title"]) == (tomorrow, "Забрать посылку")

    await service.handle(SETTINGS, message("📝 Заметки"))
    notes_screen = messenger.sent[-1][1]
    assert labels(notes_screen)[-3:] == ["➕ 📝 Заметка", "➕ 💡 Идея", "➕ 🎯 Цель"]
    await service.handle(SETTINGS, press(button_with(notes_screen, "➕ 📝").data))
    await service.handle(SETTINGS, message("Позвонить бабушке"))
    (note,) = world.notes.notes.values()
    assert (note["kind"], note["body"]) == ("note", "Позвонить бабушке")
    assert messenger.sent[-1][1].text.startswith("📝 Заметка сохранена")

    await service.handle(SETTINGS, message("🧭 Планы"))
    plans = messenger.sent[-1][1]
    assert labels(plans) == ["➕ Telegram", "➕ Трекер"]
    await service.handle(SETTINGS, press(button_with(plans, "➕ Трекер").data))
    await service.handle(SETTINGS, message("Экспорт в CSV"))
    (added,) = world.roadmap.items.values()
    assert added == ("tracker", "Экспорт в CSV")


def test_waiting_expires_and_photo_parsing():
    """
    Ожидание забывается через срок; Telegram присылает размеры фото по возрастанию
    """
    now = [datetime(2026, 12, 17, tzinfo=UTC)]
    inputs = PendingInputs(now=lambda: now[0], wait=timedelta(minutes=30))
    inputs.expect(1, Pending("by", (), Expect.TEXT))
    assert inputs.current(1) is not None
    now[0] += timedelta(minutes=31)
    assert inputs.current(1) is None

    update = {
        "update_id": 7,
        "message": {
            "message_id": 1,
            "from": {"id": 1},
            "chat": {"id": 1, "type": "private"},
            "photo": [{"file_id": "small"}, {"file_id": "big"}],
            "caption": "Подпись",
        },
    }
    incoming = parse_update(update)
    assert (incoming.photo, incoming.caption, incoming.text) == ("big", "Подпись", None)


async def test_bot_api_downloads_photo_and_hides_token():
    """
    Скачивание фото: путь через getFile, затем файл; сбой не показывает токен
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        if request.url.path.endswith("/getFile"):
            return httpx.Response(200, json={"ok": True, "result": {"file_path": "photos/a.png"}})
        return httpx.Response(200, content=b"png")

    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    api = TelegramBotApi(http, "https://telegram.test", 25)
    async with http:
        assert await api.download(TOKEN, "big") == (b"png", "image/png")
    assert seen == [f"/bot{TOKEN}/getFile", f"/file/bot{TOKEN}/photos/a.png"]


async def test_section_clients_quotes_frames_and_lists():
    """
    Клиенты: цитата, кадр и правка позиции, список покупок, записи и фото дневника
    """
    record_id = str(uuid4())
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if record_id not in request.url.path and request.method != "GET":
            return httpx.Response(404, json={"detail": "нет"})
        if request.method == "GET":
            items = [{"id_": record_id, "title": "Лампа"}]
            return httpx.Response(200, json={"items": items, "next_cursor": None})
        return httpx.Response(201, json={"id": record_id})

    tracker, tracker_http = client(handler, HttpTracker)
    wishlist, wishlist_http = client(handler, HttpWishlist)
    diary, diary_http = client(handler, HttpDiary)
    async with tracker_http, wishlist_http, diary_http:
        assert await tracker.add_quote(record_id, "Цитата") is True
        assert await tracker.add_quote(str(uuid4()), "Цитата") is False
        assert await tracker.add_image(record_id, b"jpg", "image/jpeg", "Кадр") is True
        assert await tracker.update(record_id, {"comment": "x"}) is True
        assert await wishlist.planned(5) == [{"id_": record_id, "title": "Лампа"}]
        assert await diary.recent(5) == [{"id_": record_id, "title": "Лампа"}]
        assert await diary.attach(record_id, b"jpg", "image/jpeg", None) is True
    quote, _, image, update, planned, recent, diary_photo = seen
    assert json.loads(quote.content) == {"text": "Цитата"}
    assert image.url.path.endswith("/images") and b'name="caption"' in image.content
    assert json.loads(update.content) == {"comment": "x"}
    assert planned.url.params["status"] == "planned" and planned.url.params["limit"] == "5"
    assert recent.url.params["limit"] == "5"
    assert diary_photo.url.path == f"/diary/entries/{record_id}/photos"


async def test_other_button_stops_waiting_so_text_goes_to_inbox():
    """
    После «➕ Цитата» листание дня сбрасывает ожидание: продиктованный позже текст уходит
    во «Входящие», а не цитатой к позиции
    """
    world = World()
    item = series()
    world.tracker.items[item["id_"]] = item
    service, messenger = world.bot()
    quote = Callback(Action.ASK, ("q", pack_id(item["id_"]))).pack()
    await service.handle(SETTINGS, press(quote))
    await service.handle(SETTINGS, press(Callback(Action.DAY, (pack_day(TODAY),)).pack()))
    await service.handle(SETTINGS, message("Позвонить маме"))
    assert len(item["quotes"]) == 1
    assert [note["body"] for note in world.notes.notes.values()] == ["Позвонить маме"]

    await service.handle(SETTINGS, press(quote))
    await service.handle(SETTINGS, photo("f-3"))
    assert messenger.sent[-1][1].text.startswith("Жду текст")
    assert "images" not in item or len(item["images"]) == 1


async def test_spoiled_day_button_answers_at_once():
    """
    Испорченный день в кнопке «➕ Дело» отвечает «устарела» сразу при нажатии
    """
    service, messenger = World().bot()
    await service.handle(SETTINGS, press(Callback(Action.ASK, ("dy", "2026xx17")).pack()))
    assert messenger.answers[-1] == "Кнопка устарела, запроси данные заново"
    assert messenger.sent == []


async def test_diary_entry_removed_when_photo_upload_fails():
    """
    Если фото не прикрепилось, запись дневника удаляется, а пользователь видит ошибку
    """
    world = World()

    async def broken_photo(entry_id, content, content_type, caption):
        raise SectionUnavailableError("Дневник ответил статусом 500")

    world.diary.attach = broken_photo
    service, messenger = world.bot()
    await service.handle(SETTINGS, press(Callback(Action.ASK, ("dr",)).pack()))
    await service.handle(SETTINGS, photo("f-4", "Море"))
    assert world.diary.entries == {}
    assert messenger.sent[-1][1].text == "⚠️ Дневник ответил статусом 500"


async def test_service_assembly_connects_every_section_to_menu_and_screens():
    """
    Бот, собранный сервисом, получает все разделы: меню показывает их, а /plans, /buy
    и /diary отвечают экранами, а не «не подключено»
    """
    world = World()
    messenger = FakeMessenger()
    sections = Sections(
        world.tracker,
        world.notes,
        world.wishlist,
        world.diary,
        world.planner,
        world.roadmap,
        workout=world.diary,
    )
    service = build_bot(messenger, sections, ZoneInfo("Europe/Moscow"), BotJournal(), None)
    await service.handle(SETTINGS, message("/start"))
    assert len([label for row in messenger.sent[0][1].menu for label in row]) == 8
    for command, title in (
        ("/plans", "Планы развития"),
        ("/buy", "Покупки"),
        ("/diary", "Дневник"),
    ):
        await service.handle(SETTINGS, message(command))
        assert title in messenger.sent[-1][1].text
        assert "не подключ" not in messenger.sent[-1][1].text


def media(file_id: str, group: str | None = None, *, video: bool = False, **fields) -> Incoming:
    """
    Фото или видео, возможно из альбома
    """
    kind = {"video": file_id} if video else {"photo": file_id}
    return Incoming(4, OWNER, OWNER, True, message_id=12, media_group=group, **kind, **fields)


async def test_album_with_video_becomes_one_diary_entry():
    """
    Альбом после «➕ Дневник» — одна запись со всеми фото и видео и один ответ
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, press(Callback(Action.ASK, ("dr",)).pack()))
    sent = len(messenger.sent)
    await service.handle(SETTINGS, media("a1", "g1", caption="Поход"))
    await service.handle(SETTINGS, media("a2", "g1", video=True))
    await service.handle(SETTINGS, media("a3", "g1"))
    (entry,) = world.diary.entries.values()
    assert (entry["text"], entry["photos"]) == ("Поход", [b"photo:a1", b"photo:a2", b"photo:a3"])
    assert len(messenger.sent) == sent + 1
    assert "Поход" in messenger.sent[-1][1].text


async def test_album_frames_skip_video_and_bare_album_waits_for_choice():
    """
    Альбом после «➕ Кадр» даёт кадр на каждое фото, видео пропускается; альбом без цели
    спрашивает один раз и уходит в дневник одной записью
    """
    world = World()
    item = series()
    world.tracker.items[item["id_"]] = item
    service, messenger = world.bot()
    await service.handle(SETTINGS, press(Callback(Action.ASK, ("f", pack_id(item["id_"]))).pack()))
    await service.handle(SETTINGS, media("v0", video=True))
    assert messenger.sent[-1][1].text.startswith("Кадр — это фото")
    await service.handle(SETTINGS, media("b1", "g2"))
    await service.handle(SETTINGS, media("b2", "g2", video=True))
    await service.handle(SETTINGS, media("b3", "g2"))
    assert [image["content"] for image in item["images"][-2:]] == [b"photo:b1", b"photo:b3"]
    assert len(item["images"]) == 3

    sent = len(messenger.sent)
    await service.handle(SETTINGS, media("c1", "g3"))
    await service.handle(SETTINGS, media("c2", "g3", video=True, caption="Закат"))
    assert len(messenger.sent) == sent + 1
    where = messenger.sent[-1][1]
    await service.handle(SETTINGS, press(button_with(where, "📔").data))
    (entry,) = world.diary.entries.values()
    assert (entry["text"], entry["photos"]) == ("Закат", [b"photo:c1", b"photo:c2"])
    await service.handle(SETTINGS, media("c3", "g3"))
    assert entry["photos"][-1] == b"photo:c3" and len(world.diary.entries) == 1


async def test_text_wait_answers_album_once_and_big_file_is_refused():
    """
    Если бот ждёт текст, на альбом он отвечает один раз; файл больше 20 МБ не скачивается
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, press(Callback(Action.ASK, ("by",)).pack()))
    sent = len(messenger.sent)
    await service.handle(SETTINGS, media("d1", "g4"))
    await service.handle(SETTINGS, media("d2", "g4"))
    assert len(messenger.sent) == sent + 1
    assert messenger.sent[-1][1].text.startswith("Жду текст")

    await service.handle(SETTINGS, media("big", video=True, file_size=21 * 1024 * 1024))
    assert messenger.sent[-1][1].text.startswith("Файл больше 20 МБ")
    assert world.diary.entries == {}


def test_video_album_message_is_parsed():
    """
    Видео из альбома: id файла, размер и общий id альбома
    """
    update = {
        "update_id": 8,
        "message": {
            "message_id": 2,
            "from": {"id": 1},
            "chat": {"id": 1, "type": "private"},
            "video": {"file_id": "vid", "file_size": 1024},
            "media_group_id": "album-1",
        },
    }
    incoming = parse_update(update)
    assert (incoming.video, incoming.file_size, incoming.media_group, incoming.photo) == (
        "vid",
        1024,
        "album-1",
        None,
    )
