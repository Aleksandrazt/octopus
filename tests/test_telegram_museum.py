"""
Проверки личного музея в боте: работа дня, другая работа, добавление фото и текстом,
развеска по залам и клиент сервиса Museum
"""

import json
from datetime import date

import httpx
import pytest

from services.telegram.callbacks import Action, Callback, pack_id
from services.telegram.capture import Destination, route
from services.telegram.contracts import Button, Incoming, Photo, Reply, SectionUnavailableError
from services.telegram.museum_client import HttpMuseum
from services.telegram.museum_views import artwork_caption, artwork_fields
from services.telegram.telegram_client import TelegramBotApi
from tests.test_telegram import (
    OWNER,
    SETTINGS,
    TODAY,
    TOKEN,
    bot,
    button_with,
    message,
    press,
    section_client,
)
from tests.test_telegram_capture import World, labels

pytestmark = pytest.mark.anyio


def photo(file_id: str, caption: str | None = None, group: str | None = None) -> Incoming:
    """
    Присланное фото с подписью и, если задан, альбомом
    """
    return Incoming(
        5, OWNER, OWNER, True, photo=file_id, caption=caption, media_group=group, message_id=12
    )


def video(file_id: str, group: str | None = None) -> Incoming:
    """
    Присланное видео, если задан, в альбоме
    """
    return Incoming(6, OWNER, OWNER, True, video=file_id, media_group=group, message_id=13)


def card(messenger) -> Photo:
    """
    Последняя присланная картинка-карточка
    """
    return messenger.photos[-1][1][0]


def test_artwork_text_becomes_title_author_place_notes_and_tags():
    """
    «Название, автор, где увидела, заметка»: #слова — теги, их нет в названии и авторе
    """
    fields = artwork_fields("Звёздная ночь #ночь, Ван Гог, MoMA, Нью-Йорк — вихри неба")
    assert fields == {
        "title": "Звёздная ночь",
        "author": "Ван Гог",
        "seen_at": "MoMA",
        "notes": "Нью-Йорк — вихри неба",
        "tags": ["ночь"],
    }
    assert artwork_fields("#закат") == {"title": "Без названия", "notes": "", "tags": ["закат"]}
    assert route("Картина Ирисы, Ван Гог") == (Destination.ARTWORK, "Ирисы, Ван Гог")


def test_caption_shows_known_fields_only():
    """
    Подпись работы: название, автор и эпоха, вид, место и дата, теги и заметка
    """
    work = {
        "title": "Ирисы <1>",
        "author": "Ван Гог",
        "era": "1889",
        "kind": "painting",
        "seen_at": "Гетти",
        "seen_on": "2024-05-12",
        "tags": ["цветы"],
        "notes": "",
    }
    assert artwork_caption(work) == (
        "<b>Ирисы &lt;1&gt;</b>\nВан Гог · 1889\nКартина\n📍 Гетти · 12.05.2024\n#цветы"
    )
    assert artwork_caption({"title": "Без всего"}) == "<b>Без всего</b>"


async def test_museum_screen_shows_daily_work_and_another():
    """
    «🖼 Музей» присылает обложку работы дня с подписью и кнопками; «Другая работа» — другую
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("🖼 Музей"))
    empty = messenger.sent[-1][1]
    assert "Работ с изображениями пока нет" in empty.text and labels(empty) == ["➕ 🖼 Работа"]

    first = await world.museum.create({"title": "Ирисы", "author": "Ван Гог"})
    await world.museum.add_image(first, b"irises", "image/jpeg")
    second = await world.museum.create({"title": "Ночь"})
    await world.museum.add_image(second, b"night", "image/jpeg")
    await service.handle(SETTINGS, message("/museum"))
    shown = card(messenger)
    assert shown.content == b"irises" and shown.caption.startswith("<b>Ирисы</b>\nВан Гог")
    assert labels(Reply("", shown.buttons)) == ["🔀 Другая работа", "🏛 В зал", "➕ 🖼 Работа"]

    await service.handle(SETTINGS, press(labelled(shown, "🔀").data))
    assert card(messenger).content == b"night"


def labelled(shown: Photo, start: str):
    """
    Кнопка картинки по началу подписи
    """
    return button_with(Reply("", shown.buttons), start)


async def test_photo_with_caption_and_album_become_one_work():
    """
    «➕ Работа» и фото с подписью создают работу; остальные фото альбома добавляются в неё
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("🖼 Музей"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "➕ 🖼").data))
    assert "фото или альбом с подписью" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, photo("a-1", "Ирисы, Ван Гог, Гетти", group="album"))
    await service.handle(SETTINGS, photo("a-2", group="album"))
    await service.handle(SETTINGS, video("a-3", group="album"))
    (work,) = world.museum.works.values()
    assert (work["title"], work["author"], work["seen_at"]) == ("Ирисы", "Ван Гог", "Гетти")
    assert [image["content"] for image in work["images"]] == [b"photo:a-1", b"photo:a-2"]
    saved = messenger.sent[-1][1]
    assert "Добавлено в личный музей" in saved.text
    assert labels(saved) == ["↩️ Не туда", "Открыть"]

    await service.handle(SETTINGS, press(button_with(saved, "Открыть").data))
    assert card(messenger).content == b"photo:a-1"
    await service.handle(SETTINGS, press(button_with(saved, "↩️").data))
    assert world.museum.works == {}
    assert "Ирисы, Ван Гог, Гетти" in messenger.edited[-1][1].text


async def test_photo_without_caption_asks_title_and_bare_photo_goes_to_museum():
    """
    Фото без подписи: бот спрашивает название; фото без цели можно отправить «🖼 В музей»
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, photo("b-1", group="g"))
    await service.handle(SETTINGS, photo("b-2", group="g"))
    where = messenger.sent[-1][1]
    assert labels(where) == [
        "📔 В дневник за сегодня",
        "🖼 В музей",
        "🩺 В назначения врача",
        "✖️ Отмена",
    ]
    await service.handle(SETTINGS, press(button_with(where, "🖼").data))
    assert messenger.edited[-1][1].text.startswith("✍️ Как называется работа?")
    await service.handle(SETTINGS, message("Подсолнухи, Ван Гог"))
    (work,) = world.museum.works.values()
    assert work["title"] == "Подсолнухи"
    assert [image["content"] for image in work["images"]] == [b"photo:b-1", b"photo:b-2"]

    await service.handle(SETTINGS, press(button_with(where, "🖼").data))
    assert messenger.edited[-1][1].text == "Фото уже не найти: пришли его ещё раз"


async def test_text_work_video_refusal_and_failed_upload():
    """
    «Картина …» создаёт работу без изображения; видео в музей не принимается; сбой
    загрузки удаляет созданную работу
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Картина Сирень, Врубель"))
    (work,) = world.museum.works.values()
    assert (work["title"], work["author"], work["images"]) == ("Сирень", "Врубель", [])
    await service.handle(SETTINGS, press(Callback(Action.ARTWORK, (pack_id(work["id_"]),)).pack()))
    assert messenger.sent[-1][1].text.startswith("🖼 <b>Сирень</b>")

    await service.handle(SETTINGS, message("🖼 Музей"))
    add = button_with(messenger.sent[-1][1], "➕ 🖼").data
    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, video("v-1"))
    assert messenger.sent[-1][1].text.startswith("В музей кладутся только фото")

    world.museum.failing_upload = True
    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, photo("c-1", "Демон"))
    assert messenger.sent[-1][1].text == "⚠️ Музей недоступен"
    assert len(world.museum.works) == 1


async def test_hang_work_into_hall():
    """
    «🏛 В зал» предлагает залы с галочкой у тех, где работа висит; выбор вешает её
    """
    world = World()
    service, messenger = world.bot()
    work_id = await world.museum.create({"title": "Ирисы"})
    await world.museum.add_image(work_id, b"irises", "image/jpeg")
    await service.handle(SETTINGS, message("🖼 Музей"))
    await service.handle(SETTINGS, press(labelled(card(messenger), "🏛").data))
    halls = messenger.sent[-1][1]
    assert labels(halls) == ["Ван Гог", "Ночь"]
    await service.handle(SETTINGS, press(button_with(halls, "Ночь").data))
    assert messenger.answers[-1] == "Повешено в зал «Ночь»"
    assert "в зале «Ночь»" in messenger.edited[-1][1].text
    await service.handle(SETTINGS, press(labelled(card(messenger), "🏛").data))
    assert labels(messenger.sent[-1][1]) == ["Ван Гог", "✓ Ночь"]

    world.museum.rooms.clear()
    await service.handle(SETTINGS, press(labelled(card(messenger), "🏛").data))
    assert "Залов пока нет" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, press(button_with(halls, "Ночь").data))
    assert messenger.answers[-1] == "Зала или работы больше нет"
    world.museum.works.clear()
    await service.handle(SETTINGS, press(labelled(card(messenger), "🏛").data))
    assert messenger.answers[-1] == "Работы больше нет в музее"


async def test_museum_is_hidden_without_address():
    """
    Без адреса музея в меню нет раздела, а команда отвечает, что он не подключён
    """
    service, messenger = bot()
    await service.handle(SETTINGS, message("/start"))
    assert "🖼 Музей" not in [label for row in messenger.sent[-1][1].menu for label in row]
    await service.handle(SETTINGS, message("/museum"))
    assert messenger.sent[-1][1].text == "⚠️ Музей не подключён к боту"


async def test_museum_client_requests():
    """
    Клиент: работа дня по дате, случайная без показанной, работа с изображением, залы,
    развеска и удаление; отсутствие работы и зала — None и False
    """
    seen = []
    work = {"id_": "w", "title": "Ирисы"}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        routes = {
            "/museum/works/daily": httpx.Response(200, json={"work": work}),
            "/museum/works/random": httpx.Response(200, json={"work": None}),
            "/museum/works/w": httpx.Response(200, json=work),
            "/museum/works/x": httpx.Response(404, json={"detail": "нет"}),
            "/museum/works": httpx.Response(201, json={"id": "w"}),
            "/museum/works/w/images": httpx.Response(201, json={"id": "i"}),
            "/museum/works/x/images": httpx.Response(404, json={"detail": "нет"}),
            "/museum/images/i/content": httpx.Response(
                200, content=b"png", headers={"content-type": "image/png"}
            ),
            "/museum/halls": httpx.Response(200, json=[{"id_": "h", "title": "Ночь"}]),
            "/museum/halls/h/works": httpx.Response(200, json={"status": "ok"}),
            "/museum/halls/x/works": httpx.Response(404, json={"detail": "нет"}),
            "/museum/works/bulk-delete": httpx.Response(200, json={"deleted": 1}),
        }
        return routes[path]

    museum, http = section_client(handler, HttpMuseum)
    async with http:
        assert await museum.daily(date(2026, 12, 18)) == work
        assert await museum.random("w") is None
        assert await museum.random(None) is None
        assert await museum.work("w") == work and await museum.work("x") is None
        assert await museum.create({"title": "Ирисы"}) == "w"
        assert await museum.add_image("w", b"jpg", "image/jpeg")
        assert not await museum.add_image("x", b"jpg", "image/jpeg")
        assert await museum.image("i") == (b"png", "image/png")
        assert [(hall.place_id, hall.title) for hall in await museum.halls()] == [("h", "Ночь")]
        assert await museum.hang("h", "w") and not await museum.hang("x", "w")
        assert await museum.delete("w")
    assert seen[0].url.params["day"] == "2026-12-18"
    assert seen[1].url.params["exclude"] == "w" and "exclude" not in seen[2].url.params
    assert json.loads(seen[-2].content) == {"work_id": "w"}


async def test_museum_client_rejects_strange_answers():
    """
    Непонятный ответ музея — понятная ошибка раздела
    """
    museum, http = section_client(lambda request: httpx.Response(200, json=[]), HttpMuseum)
    async with http:
        with pytest.raises(SectionUnavailableError):
            await museum.daily(TODAY)
    museum, http = section_client(lambda request: httpx.Response(200, json={}), HttpMuseum)
    async with http:
        with pytest.raises(SectionUnavailableError):
            await museum.halls()


async def test_single_photo_is_sent_with_buttons():
    """
    Одиночная картинка уходит с кнопками под ней
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "result": {}})

    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    api = TelegramBotApi(http, "https://telegram.test", poll_seconds=1)
    shown = Photo(b"png", "image/png", "Ирисы")
    button = Callback(Action.ARTWORK_RANDOM, (pack_id("8c1f8a1e-6d10-4d0e-9a59-14a5b2b9a3c4"),))
    async with http:
        await api.send_photos(TOKEN, OWNER, [shown])
        await api.send_photos(
            TOKEN, OWNER, [Photo(b"png", "image/png", None, [[Button("🔀", button.pack())]])]
        )
    assert b"reply_markup" not in seen[0].content
    assert b"inline_keyboard" in seen[1].content
