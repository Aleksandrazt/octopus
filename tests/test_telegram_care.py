"""
Проверки раздела «Здоровье и уход» в боте: день ухода, отметка приёма, рецепты, рецепт
в план дня и клиент сервиса Care
"""

import json
from datetime import date, time, timedelta
from uuid import uuid4

import httpx
import pytest

from services.telegram.callbacks import Action, Callback, pack_day
from services.telegram.care_client import HttpCare
from services.telegram.care_views import pack_time, unpack_time
from tests.test_telegram import SETTINGS, TODAY, button_with, message, press, section_client
from tests.test_telegram_capture import World, labels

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
