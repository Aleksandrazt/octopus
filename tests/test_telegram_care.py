"""
Проверки раздела «Здоровье и уход» в боте: день ухода, отметка приёма, рецепты, рецепт
в план дня, назначения врача и клиент сервиса Care
"""

import json
from datetime import date, time, timedelta
from uuid import uuid4

import httpx
import pytest

from services.telegram.callbacks import Action, Callback, pack_day
from services.telegram.care_client import HttpCare
from services.telegram.care_screens import PHOTO_LIMIT
from services.telegram.care_views import (
    TEXT_CUT,
    pack_time,
    prescription_fields,
    prescription_reply,
    unpack_time,
)
from services.telegram.text import MESSAGE_LIMIT
from tests.test_telegram import SETTINGS, TODAY, button_with, message, press, section_client
from tests.test_telegram_capture import World, labels
from tests.test_telegram_museum import photo, video

pytestmark = pytest.mark.anyio

OMEGA = str(uuid4())
SYRNIKI = str(uuid4())


def world_with_doses() -> World:
    """
    Бот с утренним и вечерним приёмом и одним рецептом
    """
    world = World()
    world.care.doses = [
        {"medicine_id": OMEGA, "title": "Омега-3", "dose": "1 капсула", "time": "09:00:00"},
        {"medicine_id": OMEGA, "title": "Омега-3", "dose": "1 капсула", "time": "21:00:00"},
    ]
    world.care.cookbook[SYRNIKI] = {
        "id_": SYRNIKI,
        "title": "Сырники",
        "cook_minutes": 25,
        "servings": 2,
        "ingredients": [{"name": "Творог", "amount": "400 г"}, {"name": "Соль", "amount": ""}],
        "steps": ["Смешать", "Обжарить"],
    }
    return world


def test_dose_time_fits_button():
    """
    Время приёма помещается в кнопку четырьмя цифрами и читается обратно
    """
    assert pack_time(time(9, 5)) == "0905"
    assert unpack_time("2130") == time(21, 30)


async def test_care_screen_shows_skin_steps_and_doses():
    """
    «🌿 Уход» показывает уход утром и вечером с выделенным средством и приёмы с кнопками
    """
    world = world_with_doses()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("🌿 Уход"))
    reply = messenger.sent[-1][1]
    assert world.care.days == [TODAY]
    assert "☀️ Утро: Bioderma → SPF 30" in reply.text
    assert "🌙 Вечер: Bioderma → <b>ретинол</b>" in reply.text
    assert "⬜ 09:00 Омега-3 · 1 капсула" in reply.text and "Выпито 0 из 2" in reply.text
    assert labels(reply) == [
        "⬜ 09:00 Омега-3",
        "⬜ 21:00 Омега-3",
        "◀️",
        "🔄",
        "▶️",
        "🍳 Рецепты",
        "🩺 Назначения",
    ]


async def test_dose_button_marks_intake_and_redraws_day():
    """
    Кнопка приёма отмечает его выпитым и перерисовывает день; повторное нажатие снимает
    """
    world = world_with_doses()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/care"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "⬜ 09:00").data))
    redrawn = messenger.edited[-1][1]
    assert messenger.answers[-1] == "Выпито"
    assert "✅ 09:00 <s>Омега-3 · 1 капсула</s>" in redrawn.text
    assert "Выпито 1 из 2" in redrawn.text

    await service.handle(SETTINGS, press(button_with(redrawn, "✅ 09:00").data))
    assert messenger.answers[-1] == "Отметка снята"
    assert "Выпито 0 из 2" in messenger.edited[-1][1].text


async def test_missing_dose_and_other_day():
    """
    Исчезнувший приём даёт короткий ответ, стрелка показывает соседний день
    """
    world = world_with_doses()
    service, messenger = world.bot()
    gone = Callback(Action.DOSE, ("AAAAAAAAAAAAAAAAAAAAAA", "1200", "1", pack_day(TODAY))).pack()
    await service.handle(SETTINGS, press(gone))
    assert messenger.answers[-1] == "Этого приёма больше нет в расписании"

    await service.handle(SETTINGS, message("/care"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "▶️").data))
    assert world.care.days[-1] == TODAY + timedelta(days=1)


async def test_recipe_card_and_plan_for_today():
    """
    Рецепт открывается из списка и ставится в план на сегодня один раз, без дубля при повторе
    """
    world = world_with_doses()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/recipes"))
    listing = messenger.sent[-1][1]
    assert labels(listing) == ["Сырники"]

    await service.handle(SETTINGS, press(button_with(listing, "Сырники").data))
    recipe = messenger.sent[-1][1]
    assert recipe.text.splitlines()[:2] == ["<b>🍳 Сырники</b>", "⏱ 25 мин · 🍽 порций: 2"]
    assert "• Творог — 400 г\n• Соль" in recipe.text and "2. Обжарить" in recipe.text
    assert labels(recipe) == ["📅 В план на сегодня", "🍳 Рецепты"]

    await service.handle(SETTINGS, press(button_with(recipe, "📅").data))
    assert messenger.answers[-1] == "Добавлено в план на сегодня"
    assert world.planner.added == [(TODAY, "Приготовить «Сырники»", "recipe", SYRNIKI)]

    await service.handle(SETTINGS, press(button_with(recipe, "📅").data))
    assert messenger.answers[-1] == "Уже в плане на сегодня"
    assert len(world.planner.added) == 1


async def test_empty_recipes_and_missing_recipe():
    """
    Без рецептов — подсказка, удалённый рецепт — короткий ответ
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/recipes"))
    assert "Рецептов пока нет" in messenger.sent[-1][1].text
    await service.handle(
        SETTINGS, press(Callback(Action.RECIPE, ("AAAAAAAAAAAAAAAAAAAAAA",)).pack())
    )
    assert messenger.answers[-1] == "Этого рецепта больше нет"


async def test_care_client_requests():
    """
    Клиент Care: день, отметка приёма значением, рецепты по алфавиту; нет приёма — False
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, request.url.query.decode(), request.content))
        if request.url.path.endswith("/intakes"):
            status = 422 if b"12:00" in request.content else 200
            return httpx.Response(status, json={})
        if request.url.path == "/care/recipes":
            return httpx.Response(200, json={"items": [{"id_": SYRNIKI, "title": "Сырники"}]})
        if request.url.path.startswith("/care/recipes/"):
            return httpx.Response(404, json={"detail": "Рецепт не найден"})
        return httpx.Response(200, json={"day": "2026-12-18", "skin": [], "doses": []})

    care, http = section_client(handler, HttpCare)
    async with http:
        assert (await care.day(date(2026, 12, 18)))["doses"] == []
        assert await care.mark(OMEGA, date(2026, 12, 18), time(9), True) is True
        assert await care.mark(OMEGA, date(2026, 12, 18), time(12), True) is False
        assert [place.title for place in await care.recipes()] == ["Сырники"]
        assert await care.recipe(SYRNIKI) is None
    assert seen[0][1] == "/care/days/2026-12-18"
    method, path, _, body = seen[1]
    assert (method, path) == ("PUT", f"/care/medicines/{OMEGA}/intakes")
    assert json.loads(body) == {"day": "2026-12-18", "time": "09:00:00", "taken": True}
    assert "sort_by=title" in seen[3][2]


def test_prescription_text_becomes_reason_and_instructions():
    """
    Повод — до первой запятой или строки, остальное — как лечиться; длинный текст не теряется
    """
    fields = prescription_fields("Ангина\nАмоксициллин, 7 дней", TODAY)
    assert fields == {
        "title": "Ангина",
        "issued_on": TODAY.isoformat(),
        "instructions": "Амоксициллин, 7 дней",
    }
    assert prescription_fields("Ангина", TODAY)["instructions"] is None
    for text in ("слово " * 60, "слово " * 60 + ", дважды в день"):
        long = prescription_fields(text, TODAY)
        assert len(long["title"]) <= 200
        assert long["instructions"] == text.strip()


def test_long_prescription_says_it_is_cut():
    """
    Назначение длиннее сообщения Telegram не обрезается молча
    """
    card = {"id_": OMEGA, "title": "Ангина", "issued_on": "2026-12-20"}
    whole = prescription_reply(card | {"instructions": "По 2 дозы <утром>", "doctor": "ЛОР"})
    assert whole.text == ("<b>🩺 Ангина</b>\n📅 20.12.2026 · 👩‍⚕️ ЛОР\n\nПо 2 дозы &lt;утром&gt;")
    cut = prescription_reply(card | {"instructions": "По 2 дозы утром\n" * 400})
    assert len(cut.text) <= MESSAGE_LIMIT and cut.text.endswith(TEXT_CUT)


async def test_prescriptions_list_and_card_with_photos():
    """
    «🩺 Назначения» показывает свежие сверху, карточка присылает текст и все фото
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/prescriptions"))
    empty = messenger.sent[-1][1]
    assert "Назначений пока нет" in empty.text and labels(empty) == ["➕ 🩺 Назначение"]

    await world.care.add_prescription({"title": "Гастрит", "issued_on": "2025-02-01"})
    fresh = await world.care.add_prescription(
        {"title": "Ангина", "issued_on": "2026-11-20", "instructions": "Полоскать"}
    )
    for content in (b"front", b"back", b"x" * (PHOTO_LIMIT + 1)):
        await world.care.add_prescription_image(fresh, content, "image/jpeg")
    await service.handle(SETTINGS, message("/care"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "🩺").data))
    listing = messenger.sent[-1][1]
    assert labels(listing) == ["20.11.2026 · Ангина", "01.02.2025 · Гастрит", "➕ 🩺 Назначение"]

    await service.handle(SETTINGS, press(button_with(listing, "20.11").data))
    assert "Полоскать" in messenger.sent[-1][1].text
    assert [shown.content for shown in messenger.photos[-1][1]] == [b"front", b"back"]
    # Фото тяжелее предела Telegram приходит файлом
    assert len(messenger.files) == 1

    gone = Callback(Action.PRESCRIPTION, ("AAAAAAAAAAAAAAAAAAAAAA",)).pack()
    await service.handle(SETTINGS, press(gone))
    assert messenger.answers[-1] == "Этого назначения больше нет"


async def test_album_with_caption_becomes_one_prescription():
    """
    «➕ Назначение» и альбом с подписью создают одно назначение за сегодня; «Не туда» его убирает
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/prescriptions"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "➕").data))
    assert "фото или альбом с подписью" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, photo("a-1", "Ангина, полоскать горло", group="album"))
    await service.handle(SETTINGS, photo("a-2", group="album"))
    await service.handle(SETTINGS, video("a-3", group="album"))
    (order,) = world.care.orders.values()
    assert (order["title"], order["instructions"]) == ("Ангина", "полоскать горло")
    assert order["issued_on"] == TODAY.isoformat()
    assert [image["content"] for image in order["images"]] == [b"photo:a-1", b"photo:a-2"]
    assert world.museum.works == {}
    saved = messenger.sent[-1][1]
    assert "Добавлено в назначения врача" in saved.text

    await service.handle(SETTINGS, press(button_with(saved, "Открыть").data))
    assert messenger.sent[-1][1].text.startswith("<b>🩺 Ангина</b>")
    await service.handle(SETTINGS, press(button_with(saved, "↩️").data))
    assert world.care.orders == {}
    assert "Ангина, полоскать горло" in messenger.edited[-1][1].text


async def test_bare_photos_ask_what_is_treated():
    """
    Фото без кнопки и подписи: выбор «В назначения врача», затем вопрос, что лечим
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, photo("b-1", group="g"))
    await service.handle(SETTINGS, photo("b-2", group="g"))
    where = messenger.sent[-1][1]
    await service.handle(SETTINGS, press(button_with(where, "🩺").data))
    assert messenger.edited[-1][1].text.startswith("✍️ Что лечим?")
    await service.handle(SETTINGS, photo("b-3", group="g"))
    await service.handle(SETTINGS, message("Бронхит"))
    (order,) = world.care.orders.values()
    assert order["title"] == "Бронхит"
    contents = [image["content"] for image in order["images"]]
    assert contents == [b"photo:b-1", b"photo:b-2", b"photo:b-3"]


async def test_text_prescription_video_refusal_and_failed_upload():
    """
    «Назначение …» создаёт запись без фото, видео не принимается, сбой загрузки не
    оставляет пустого назначения
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Назначение Гастрит, диета"))
    (order,) = world.care.orders.values()
    assert (order["title"], order["instructions"]) == ("Гастрит", "диета")

    await service.handle(SETTINGS, message("/prescriptions"))
    add = button_with(messenger.sent[-1][1], "➕").data
    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, video("v-1"))
    assert messenger.sent[-1][1].text.startswith("В назначения кладутся только фото")

    world.care.failing_upload = True
    await service.handle(SETTINGS, press(add))
    await service.handle(SETTINGS, photo("c-1", "Ангина"))
    assert messenger.sent[-1][1].text == "⚠️ Здоровье и уход недоступен"
    assert list(world.care.orders.values()) == [order]


async def test_prescription_client_requests():
    """
    Клиент Care: назначения свежие сверху, создание, фото и удаление
    """
    seen = []
    record = {"id_": OMEGA, "title": "Ангина", "issued_on": "2026-11-20", "images": []}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if path.endswith("/content"):
            return httpx.Response(200, content=b"scan", headers={"content-type": "image/png"})
        if path.endswith("/images"):
            return httpx.Response(404 if SYRNIKI in path else 201, json={"id": SYRNIKI})
        if path.endswith("/bulk-delete"):
            return httpx.Response(200, json={"deleted": 1})
        if request.method == "POST":
            return httpx.Response(201, json={"id": OMEGA})
        if path == "/care/prescriptions":
            return httpx.Response(200, json={"items": [record], "next_cursor": None})
        return httpx.Response(200, json=record)

    care, http = section_client(handler, HttpCare)
    async with http:
        assert [item["title"] for item in await care.prescriptions(50)] == ["Ангина"]
        assert (await care.prescription(OMEGA))["issued_on"] == "2026-11-20"
        assert await care.add_prescription({"title": "Ангина"}) == OMEGA
        assert await care.add_prescription_image(OMEGA, b"scan", "image/png") is True
        assert await care.add_prescription_image(SYRNIKI, b"scan", "image/png") is False
        assert await care.prescription_image(SYRNIKI) == (b"scan", "image/png")
        assert await care.delete_prescription(OMEGA) is True
    assert dict(seen[0].url.params) == {"sort_by": "issued_on", "direction": "desc", "limit": "50"}
    assert b'filename="telegram.png"' in seen[3].content
    assert json.loads(seen[-1].content) == [OMEGA]
