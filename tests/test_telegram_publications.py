"""
Тесты раздела «Публикации» в боте Telegram: список, карточка, картинки, цитаты и заметки
"""

import json

import httpx
import pytest

from services.publications.schema.publication import PLAN_POINT_LIMIT
from services.telegram.callbacks import Action, Callback, pack_id
from services.telegram.contracts import PlanAdded
from services.telegram.inputs import PLAN_NOTE_LIMIT
from services.telegram.publication_views import split_quote
from services.telegram.publications_client import HttpPublications
from tests.test_telegram import SETTINGS, button_with, message, press, section_client
from tests.test_telegram_capture import World, labels
from tests.test_telegram_sections import media

pytestmark = pytest.mark.anyio


async def draft(world: World, title: str = "Про осень") -> str:
    """
    Заготовка публикации в фальшивом разделе
    """
    return await world.publications.create(title, "<p>Листья жёлтые</p>")


async def test_menu_opens_publications_and_card():
    """
    Кнопка «✍️ Публикации» показывает заготовки кнопками, карточка — текст и кнопки
    картинки, цитаты и заметки
    """
    world = World()
    publication_id = await draft(world)
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("✍️ Публикации"))
    screen = messenger.sent[-1][1]
    assert labels(screen) == ["✍️ Про осень", "➕ Публикация"]

    await service.handle(SETTINGS, press(button_with(screen, "✍️ Про осень").data))
    card = messenger.sent[-1][1]
    assert "Листья жёлтые" in card.text and "заготовка" in card.text
    assert labels(card) == ["➕ Картинка", "➕ Цитата", "➕ Заметка", "✍️ Публикации"]
    assert pack_id(publication_id) in button_with(card, "➕ Картинка").data


async def test_empty_list_offers_new_publication():
    """
    Без заготовок раздел говорит об этом и предлагает создать публикацию
    """
    service, messenger = World().bot()
    await service.handle(SETTINGS, message("/posts"))
    assert "Заготовок и публикаций в работе нет" in messenger.sent[-1][1].text
    assert labels(messenger.sent[-1][1]) == ["➕ Публикация"]


async def test_album_becomes_illustrations_and_video_is_skipped():
    """
    После «➕ Картинка» альбом ложится картинками в публикацию, видео пропускается
    """
    world = World()
    publication_id = await draft(world)
    service, messenger = world.bot()
    ask = Callback(Action.ASK, ("il", pack_id(publication_id))).pack()
    await service.handle(SETTINGS, press(ask))
    assert "Картинка к <b>Про осень</b>" in messenger.sent[-1][1].text

    await service.handle(SETTINGS, media("v0", video=True))
    assert messenger.sent[-1][1].text.startswith("Картинка — это фото")
    await service.handle(SETTINGS, media("p1", "g1", caption="Парк"))
    await service.handle(SETTINGS, media("p2", "g1", video=True))
    await service.handle(SETTINGS, media("p3", "g1"))
    illustrations = world.publications.drafts[publication_id]["illustrations"]
    assert illustrations == [
        {"content": b"photo:p1", "caption": "Парк"},
        {"content": b"photo:p3", "caption": None},
    ]
    assert labels(messenger.sent[-1][1]) == ["Открыть публикацию"]


async def test_quote_with_source_after_dash():
    """
    После «➕ Цитата» текст становится цитатой, последняя строка после тире — источником
    """
    world = World()
    publication_id = await draft(world)
    service, messenger = world.bot()
    await service.handle(
        SETTINGS, press(Callback(Action.ASK, ("pq", pack_id(publication_id))).pack())
    )
    await service.handle(SETTINGS, message("Осень — вторая весна\n— Камю"))
    assert world.publications.drafts[publication_id]["quotes"] == [
        {"text": "Осень — вторая весна", "source": "Камю"}
    ]
    assert messenger.sent[-1][1].text == "💬 Цитата добавлена к <b>Про осень</b>"

    await service.handle(SETTINGS, press(Callback(Action.POST, (pack_id(publication_id),)).pack()))
    assert "💬 «Осень — вторая весна» — Камю" in messenger.sent[-1][1].text


async def test_note_becomes_plan_point():
    """
    После «➕ Заметка» текст с телефона становится пунктом плана публикации
    """
    world = World()
    publication_id = await draft(world)
    service, messenger = world.bot()
    await service.handle(
        SETTINGS, press(Callback(Action.ASK, ("pn", pack_id(publication_id))).pack())
    )
    assert "Заметка к <b>Про осень</b>" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, message("  Упомянуть листопад в парке  "))
    assert world.publications.drafts[publication_id]["plan"] == [
        {"text": "Упомянуть листопад в парке", "done": False}
    ]
    assert messenger.sent[-1][1].text == "📝 Заметка добавлена в план <b>Про осень</b>"
    assert labels(messenger.sent[-1][1]) == ["Открыть публикацию"]

    await service.handle(SETTINGS, press(Callback(Action.POST, (pack_id(publication_id),)).pack()))
    assert "📝 в плане: 1" in messenger.sent[-1][1].text


@pytest.mark.parametrize(
    "text,plan_limit,reply",
    [
        ("я" * 1001, 200, "Заметка длиннее 1000 знаков"),
        ("Ещё пункт", 0, "В плане публикации больше нет места"),
    ],
)
async def test_note_that_does_not_fit_is_explained(text, plan_limit, reply):
    """
    Слишком длинная заметка и полный план не теряются молча: бот объясняет причину
    """
    world = World()
    world.publications.plan_limit = plan_limit
    publication_id = await draft(world)
    service, messenger = world.bot()
    await service.handle(
        SETTINGS, press(Callback(Action.ASK, ("pn", pack_id(publication_id))).pack())
    )
    await service.handle(SETTINGS, message(text))
    assert messenger.sent[-1][1].text.startswith(reply)
    assert world.publications.drafts[publication_id]["plan"] == []


async def test_gone_publication_is_reported():
    """
    Удалённая публикация: карточка и добавление отвечают, что её больше нет
    """
    world = World()
    publication_id = await draft(world)
    service, messenger = world.bot()
    await service.handle(
        SETTINGS, press(Callback(Action.ASK, ("pq", pack_id(publication_id))).pack())
    )
    await world.publications.delete(publication_id)
    await service.handle(SETTINGS, message("Цитата"))
    assert messenger.sent[-1][1].text == "Публикации больше нет"
    await service.handle(SETTINGS, press(Callback(Action.POST, (pack_id(publication_id),)).pack()))
    assert "Публикации больше нет" in str(messenger.answers[-1])


def test_split_quote_keeps_dashes_inside_text():
    """
    Источник берётся только из отдельной последней строки с тире
    """
    assert split_quote("Жизнь — это то, что с тобой происходит") == (
        "Жизнь — это то, что с тобой происходит",
        None,
    )
    assert split_quote("Строка\n- Автор") == ("Строка", "Автор")
    assert split_quote("Только\n—") == ("Только\n—", None)


async def test_client_lists_open_publications_and_uploads():
    """
    Клиент просит заготовки и публикации в работе, отправляет картинку файлом
    и цитату с источником; 404 — публикации нет
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.method == "GET":
            return httpx.Response(200, json={"items": [{"id_": "p1"}], "next_cursor": None})
        if "missing" in request.url.path:
            return httpx.Response(404, json={"detail": "Публикация не найдена"})
        return httpx.Response(201, json={"id": "x"})

    client, http = section_client(handler, HttpPublications)
    async with http:
        assert await client.recent(5) == [{"id_": "p1"}]
        assert await client.add_illustration("p1", b"img", "image/jpeg", "Парк")
        assert await client.add_quote("p1", "Текст", "Камю")
        assert not await client.add_quote("missing", "Текст", None)
    listing, upload, quote, _ = seen
    assert listing.url.params.get_list("status") == ["draft", "in_progress"]
    assert (listing.url.params["sort_by"], listing.url.params["direction"]) == (
        "updated_at",
        "desc",
    )
    assert upload.url.path == "/publications/p1/illustrations"
    assert b'name="caption"' in upload.content and b"img" in upload.content
    assert json.loads(quote.content) == {"text": "Текст", "source": "Камю"}


@pytest.mark.parametrize(
    "status,result",
    [(201, PlanAdded.ADDED), (404, PlanAdded.GONE), (409, PlanAdded.FULL)],
)
async def test_client_adds_plan_point(status, result):
    """
    Клиент дописывает пункт плана; 404 — публикации нет, 409 — план полон
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(status, json={"position": 0} if status == 201 else {"detail": "x"})

    client, http = section_client(handler, HttpPublications)
    async with http:
        assert await client.add_plan_point("p1", "Листопад") is result
    assert seen[0].method == "POST" and seen[0].url.path == "/publications/p1/plan"
    assert json.loads(seen[0].content) == {"text": "Листопад"}


def test_note_limit_matches_publications_plan_point():
    """
    Бот режет заметку по тому же пределу, что и Publications: иначе сервис ответит 422
    """
    assert PLAN_NOTE_LIMIT == PLAN_POINT_LIMIT
