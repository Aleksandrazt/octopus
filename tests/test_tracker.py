"""
Проверки правил, импорта LiveLib, API трекера и записей о завершении в дневник
"""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, tzinfo
from typing import cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from services.common import clock
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.diary.client import HttpDiary
from services.common.diary.delivery import DiaryDelivery
from services.common.files import LocalFileStorage, StoredContent, UploadRules
from services.common.publications.client import HttpPublications
from services.common.publications.contracts import IllustrationRejectedError
from services.diary.main import app as diary_app
from services.publications.config import PublicationsConfig
from services.publications.main import app as publications_app
from services.tracker.config import TrackerConfig
from services.tracker.contracts import Images, Items, MediaStore, Quotes
from services.tracker.db.repository import (
    ImageRepository,
    ItemRepository,
    MediaRepository,
    QuoteRepository,
)
from services.tracker.diary_note import (
    FinishedItem,
    NoteImage,
    QuotedItem,
    diary_note,
    quote_diary_note,
)
from services.tracker.diary_sync import DiaryWriter
from services.tracker.enums import TitleKind, TrackStatus
from services.tracker.livelib import month_of, parse_read_shelf
from services.tracker.main import app, material_stores
from services.tracker.material_delivery import MaterialDelivery
from services.tracker.material_sync import MaterialSync
from services.tracker.models.item import TrackedItem
from services.tracker.post_draft import PLAN_POINTS, POINT_LENGTH, draft_plan
from services.tracker.publication_sync import PostDrafter
from services.tracker.schema.item import (
    CreateItem,
    ImportedItem,
    ItemListQuery,
    UpdateItem,
)
from services.tracker.service import TrackerService
from services.tracker.status_policy import with_status_dates
from services.tracker.top_creators import CreatorStats, bayesian_score, top_creators
from tests.postgres import ROOT, migrate_service

TODAY = date(2026, 12, 15)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32


def local_today() -> str:
    """
    Сегодня по часовому поясу трекера по умолчанию: в нём сервис ставит даты статусов
    """
    return clock.today_in(ZoneInfo(clock.DEFAULT_TIME_ZONE))().isoformat()


def png(seed: str) -> bytes:
    """
    Разные PNG для одной позиции: одинаковый файл второй раз не сохраняется
    """
    return PNG + seed.encode()


SHELF = """
<h1>Я  прочитала</h1>
<table class="list linear"><tbody>
<tr><td colspan="5"><h2 style="margin-top: 14px">Декабрь 2026 г.</h2></td></tr>
<tr>
  <td width="25">1</td>
  <td width="20"><span class="rating" title="Книга очень понравилась!">
    <span class="r50-darkgreen" title="рейтинг 5 из 5"></span></span></td>
  <td width="400" class="p">
    <a href="https://www.livelib.ru/book/1015860580" style="font-weight: bold">На дне</a><br>
    <a href="https://www.livelib.ru/author/2511" style="font-size:80%">Максим Горький</a>
  </td><td width="71"></td><td></td>
</tr>
<tr><td colspan="5"><h2>Ноябрь 2025 г.</h2></td></tr>
<tr>
  <td width="25">2</td><td width="20"></td>
  <td width="400" class="p">
    <a href="https://www.livelib.ru/book/1008679498" style="font-weight: bold">Тихий  Дон</a>
  </td>
</tr>
<tr>
  <td width="25">3</td>
  <td><span class="rating"><span class="r20-red"></span></span></td>
  <td width="400" class="p">
    <a href="https://www.livelib.ru/book/1015860580" style="font-weight: bold">На дне</a>
  </td>
</tr>
</tbody></table>
"""


@pytest.mark.parametrize(
    ("record", "expected"),
    [
        (
            UpdateItem(status=TrackStatus.COMPLETED),
            {"status": "completed", "finished_at": TODAY},
        ),
        (
            UpdateItem(status=TrackStatus.DROPPED, finished_at=date(2026, 1, 1)),
            {"status": "dropped", "finished_at": date(2026, 1, 1)},
        ),
        (
            UpdateItem(status=TrackStatus.PLANNED, finished_at=date(2026, 1, 1)),
            {"status": "planned", "finished_at": None},
        ),
        (
            UpdateItem(status=TrackStatus.IN_PROGRESS),
            {"status": "in_progress", "finished_at": None, "started_at": TODAY},
        ),
        (UpdateItem(rating=8), {"rating": 8}),
    ],
)
def test_status_dates_policy(record, expected):
    """
    Заполнить даты по новому статусу и не трогать правку без статуса
    """
    assert with_status_dates(record, TODAY).model_dump(exclude_unset=True) == expected


def test_status_dates_keep_saved_start():
    """
    Не менять дату начала, уже сохранённую у позиции
    """
    record = with_status_dates(UpdateItem(status=TrackStatus.IN_PROGRESS), TODAY, date(2026, 1, 2))
    assert "started_at" not in record.model_fields_set


def test_create_item_validates_fields():
    """
    Обрезать название, убрать повторы жанров и отклонить оценку вне шкалы
    """
    record = CreateItem(kind="movie", title=" Сталкер ", genres=["Драма", "драма", "Фантастика"])
    assert record.title == "Сталкер" and record.genres == ["Драма", "Фантастика"]
    for payload in ({"rating": 0}, {"rating": 11}, {"title": " "}, {"progress": -1}):
        with pytest.raises(ValidationError):
            CreateItem(**{"kind": "book", "title": "x", **payload})


def test_list_query_sorts_by_creator():
    """
    Сортировать по автору через колонку без NULL
    """
    sort = ItemListQuery(sort_by="creator").sort()
    assert sort is not None and sort.field.attribute == "creator_rank"


def test_top_creators_prefers_many_good_works():
    """
    Двадцать работ в среднем на 9 обходят одну работу на 10
    """
    stats = [
        CreatorStats(creator="Одна книга", count=1, average=10),
        CreatorStats(creator="Много книг", count=20, average=9),
        CreatorStats(creator="Средний", count=5, average=6),
    ]
    ranked = top_creators(stats, threshold=3, limit=2)
    assert [item.creator for item in ranked] == ["Много книг", "Одна книга"]
    assert ranked[0].count == 20 and ranked[0].average == 9
    overall = (10 + 20 * 9 + 5 * 6) / 26
    assert bayesian_score(stats[0], overall, 0) == 10


def test_diary_note_text():
    """
    Собрать заголовок по виду позиции, сведения строками, мысли абзацем и все кадры
    """
    images = [NoteImage(uuid4(), "image/png", None) for _ in range(12)]
    item = FinishedItem(
        kind=TitleKind.BOOK,
        title="Тихий Дон",
        rating=8,
        creator="Михаил Шолохов",
        year=1940,
        genres=["Роман"],
        platform=None,
        comment="  Сильная книга  ",
        finished_at=None,
        images=images,
    )
    note = diary_note(item, TODAY)
    assert note.title == "Прочитала книгу «Тихий Дон»"
    assert note.entry_date == TODAY and note.images == images
    assert note.text == (
        "Автор: Михаил Шолохов\nГод: 1940\nЖанры: Роман\nОценка: 8/10\n\nСильная книга"
    )


def test_quote_diary_note():
    """
    С типом «Цитата» запись хранит голый текст, автора и источник в полях и без заголовка
    """
    quote = QuotedItem(
        kind=TitleKind.BOOK,
        title="Заповедник",
        creator="Сергей Довлатов",
        text="  Ей противен сам звук твоего голоса  ",
        source="Глава 3",
    )
    template_id = uuid4()
    note = quote_diary_note(quote, TODAY, template_id)
    assert (note.entry_date, note.title, note.template_id) == (TODAY, None, template_id)
    assert note.text == "Ей противен сам звук твоего голоса" and not note.images
    assert note.values == {"author": "Сергей Довлатов", "source": "Заповедник, Глава 3"}
    bare = QuotedItem(kind=TitleKind.GAME, title="Disco", creator=None, text="Хм", source=None)
    assert quote_diary_note(bare, TODAY, template_id).values == {"source": "Disco"}

    # Тип «Цитата» удалили в дневнике: цитата уходит обычной записью
    plain = quote_diary_note(quote, TODAY, None)
    assert plain.template_id is None and not plain.values
    assert plain.title == "Цитата из «Заповедник»"
    assert plain.text == (
        "«Ей противен сам звук твоего голоса»\n— Глава 3\n\nАвтор: Сергей Довлатов"
    )


@pytest.mark.anyio
async def test_quote_template_lookup():
    """
    Тип «Цитата» узнаётся по виду показа и полям автора и источника, а не по названию
    """
    quote_fields = [
        {"id": "author", "label": "Кто", "kind": "text"},
        {"id": "source", "label": "Откуда", "kind": "text"},
    ]
    found = str(uuid4())
    listings = [
        [
            {"id_": str(uuid4()), "display": "default", "fields": quote_fields},
            {"id_": found, "display": "quote", "fields": quote_fields},
        ],
        [{"id_": str(uuid4()), "display": "quote", "fields": quote_fields[:1]}],
    ]
    for listing, expected in zip(listings, [UUID(found), None], strict=True):
        transport = httpx.MockTransport(
            lambda request, data=listing: httpx.Response(200, json=data)
        )
        async with httpx.AsyncClient(transport=transport) as http:
            assert await HttpDiary(http, "http://diary").quote_template() == expected


def test_diary_note_for_playlist():
    """
    О досмотренном плейлисте запись называет его и канал
    """
    item = FinishedItem(
        kind=TitleKind.PLAYLIST,
        title="Лекции по линейной алгебре",
        rating=None,
        creator="MIT OpenCourseWare",
        year=None,
        genres=["лекции"],
        platform=None,
        comment=None,
        finished_at=TODAY,
        images=[],
    )
    note = diary_note(item, TODAY)
    assert note.title == "Досмотрела плейлист «Лекции по линейной алгебре»"
    assert note.text == "Канал: MIT OpenCourseWare\nЖанры: лекции"


def test_livelib_shelf_parsing():
    """
    Разобрать книги, оценки, авторов и месяцы; повтор книги оставить первым
    """
    books = parse_read_shelf(SHELF)
    assert [(book.title, book.authors, book.stars, book.read_month) for book in books] == [
        ("На дне", ("Максим Горький",), 5, date(2026, 12, 1)),
        ("Тихий Дон", (), None, date(2025, 11, 1)),
    ]
    item = books[0].to_item()
    assert (item.rating, item.creator, item.import_key) == (
        10,
        "Максим Горький",
        "livelib:1015860580",
    )
    assert item.status == TrackStatus.COMPLETED and item.kind == TitleKind.BOOK
    assert month_of("Без даты") is None


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схемы Tracker и Diary в тестовой базе
    """
    migrate_service("tracker", "tracker")
    migrate_service("diary", "diary")
    migrate_service("publications", "publications")


@pytest.fixture
async def client(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить приложение Tracker без Diary с временным каталогом файлов
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    # Фильмы лежат отдельно от кадров: тесты кадров проверяют, что их каталог пуст
    monkeypatch.setenv("MEDIA_DIR", str(tmp_path.parent / f"{tmp_path.name}-media"))
    monkeypatch.setenv("MAX_IMAGE_BYTES", "1024")
    monkeypatch.delenv("DIARY_URL", raising=False)
    monkeypatch.delenv("PUBLICATIONS_URL", raising=False)
    monkeypatch.delenv("TRACKER_TIMEZONE", raising=False)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


@pytest.mark.anyio
async def test_tracker_api_crud_and_images(client, tmp_path):
    """
    Создать позицию, отметить серию, прикрепить кадры, отобрать и удалить её
    """
    response = await client.post(
        "/tracker/items",
        json={"kind": "anime", "title": "Мононокэ", "status": "in_progress", "progress": 3},
    )
    assert response.status_code == 201
    item_id = response.json()["id"]
    url = f"/tracker/items/{item_id}"
    try:
        item = (await client.get(url)).json()
        assert item["started_at"] is not None and item["progress"] == 3
        assert (await client.patch(url, json={"progress": 4, "rating": 9})).status_code == 200

        frame = await client.post(
            f"{url}/images", files={"file": ("a.png", PNG)}, data={"caption": "Лес"}
        )
        assert frame.status_code == 201
        frame_id = frame.json()["id"]
        content = await client.get(f"/tracker/images/{frame_id}/content")
        assert content.content == PNG and content.headers["content-type"] == "image/png"
        rejected = await client.post(f"{url}/images", files={"file": ("a.txt", b"not image" * 4)})
        assert rejected.status_code == 415
        missing = await client.post(f"/tracker/items/{uuid4()}/images", files={"file": ("a", PNG)})
        assert missing.status_code == 404

        item = (await client.get(url)).json()
        assert item["progress"] == 4 and item["rating"] == 9
        assert item["imported"] is False
        assert [image["caption"] for image in item["images"]] == ["Лес"]

        found = await client.get(
            "/tracker/items", params={"kind": ["anime", "series"], "status": "in_progress"}
        )
        assert item_id in {entry["id_"] for entry in found.json()["items"]}
        by_creator = await client.get("/tracker/items", params={"sort_by": "creator"})
        assert by_creator.status_code == 200
    finally:
        deleted = await client.post("/tracker/items/bulk-delete", json=[item_id])
    assert deleted.json() == {"deleted": 1}
    assert not list(tmp_path.iterdir())


@pytest.mark.anyio
async def test_tracker_frame_becomes_cover(client):
    """
    Кадр с позицией 0 становится первым, остальные нумеруются подряд без пропусков
    """
    created = await client.post("/tracker/items", json={"kind": "movie", "title": "Солярис"})
    item_id = created.json()["id"]
    url = f"/tracker/items/{item_id}"
    try:
        ids = []
        for index, caption in enumerate(["Океан", "Станция", "Дом"]):
            # Разные байты: одинаковый кадр позиция второй раз не сохраняет
            frame = PNG + bytes([index + 1])
            added = await client.post(
                f"{url}/images", files={"file": ("f.png", frame)}, data={"caption": caption}
            )
            ids.append(added.json()["id"])

        moved = await client.patch(f"/tracker/images/{ids[2]}", json={"position": 0})
        assert moved.status_code == 200
        images = (await client.get(url)).json()["images"]
        assert [(image["caption"], image["position"]) for image in images] == [
            ("Дом", 0),
            ("Океан", 1),
            ("Станция", 2),
        ]
        missing = await client.patch(f"/tracker/images/{uuid4()}", json={"position": 0})
        assert missing.status_code == 404
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_tracker_livelib_import_and_top(client):
    """
    Импортировать полку один раз, повторный импорт пропустить и посчитать топ авторов
    """
    upload = {"file": ("shelf.html", SHELF.encode())}
    first = await client.post("/tracker/import/livelib", files=upload)
    assert first.json() == {"created": 2, "skipped": 0}
    try:
        again = await client.post("/tracker/import/livelib", files=upload)
        assert again.json() == {"created": 0, "skipped": 2}
        books = (await client.get("/tracker/items", params={"kind": "book", "limit": 100})).json()
        imported = {item["title"]: item for item in books["items"]}
        assert imported["На дне"]["rating"] == 10
        assert imported["На дне"]["finished_at"] == "2026-12-01"
        assert imported["На дне"]["diary_entry_id"] is None
        assert imported["На дне"]["imported"] is True and "import_key" not in imported["На дне"]

        top = (await client.get("/tracker/creators/top", params={"kind": "book"})).json()
        gorky = next(item for item in top if item["creator"] == "Максим Горький")
        assert gorky["count"] >= 1
        empty = await client.post(
            "/tracker/import/livelib", files={"file": ("x.html", b"<html></html>")}
        )
        assert empty.status_code == 422
    finally:
        ids = [item["id_"] for item in books["items"] if item["title"] in {"На дне", "Тихий Дон"}]
        await client.post("/tracker/items/bulk-delete", json=ids)


@pytest.fixture
async def diary_http(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить настоящее приложение Diary и отдать клиент к нему
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "diary"))
    async with (
        diary_app.router.lifespan_context(diary_app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=diary_app), base_url="http://diary"
        ) as http,
    ):
        yield http


def tracker_service(engine: DatabaseEngine, files: LocalFileStorage) -> TrackerService:
    """
    Собрать сервис трекера над временным каталогом файлов
    """
    return TrackerService(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        cast(Callable[[AsyncSession], Images], ImageRepository),
        files,
        UploadRules.images(1024),
        cast(Callable[[AsyncSession], MediaStore], MediaRepository),
        files,
        today=lambda: TODAY,
    )


def diary_writer(engine: DatabaseEngine, files: LocalFileStorage, diary: HttpDiary) -> DiaryWriter:
    """
    Собрать запись в дневник поверх клиента Diary
    """
    return DiaryWriter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        cast(Callable[[AsyncSession], Quotes], QuoteRepository),
        DiaryDelivery(diary, files),
        diary,
        today=lambda: TODAY,
    )


@pytest.mark.anyio
async def test_diary_entry_needs_connected_diary(client):
    """
    Без Diary кнопки нет: features сообщает об этом, а запрос записи получает 503
    """
    assert (await client.get("/tracker/features")).json() == {
        "diary": False,
        "publications": False,
    }
    created = await client.post(
        "/tracker/items", json={"kind": "book", "title": "Дракула", "status": "completed"}
    )
    item_id = created.json()["id"]
    response = await client.post(f"/tracker/items/{item_id}/diary-entry")
    assert response.status_code == 503
    await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_diary_entry_on_request(client, diary_http, tmp_path):
    """
    Запись в дневник появляется только по запросу, один раз и с кадрами
    """
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(tmp_path)
    online = diary_writer(engine, files, HttpDiary(diary_http, "http://diary"))
    app.state.diary_writer = online
    created = await client.post(
        "/tracker/items",
        json={"kind": "movie", "title": "Сталкер", "creator": "Андрей Тарковский"},
    )
    item_id = created.json()["id"]
    entry_ids: list[str] = []
    try:
        assert (await client.get("/tracker/features")).json() == {
            "diary": True,
            "publications": False,
        }
        await client.post(
            f"/tracker/items/{item_id}/images",
            files={"file": ("zone.png", PNG, "image/png")},
            data={"caption": "Зона"},
        )
        early = await client.post(f"/tracker/items/{item_id}/diary-entry")
        assert early.status_code == 409

        await client.patch(
            f"/tracker/items/{item_id}",
            json={"status": "completed", "rating": 10, "comment": "Вау"},
        )
        assert (await client.get(f"/tracker/items/{item_id}")).json()["diary_entry_id"] is None

        def refuse(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("нет связи", request=request)

        async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as offline:
            app.state.diary_writer = diary_writer(engine, files, HttpDiary(offline, "http://d"))
            refused = await client.post(f"/tracker/items/{item_id}/diary-entry")
        assert refused.status_code == 503
        app.state.diary_writer = online

        first = await client.post(f"/tracker/items/{item_id}/diary-entry")
        assert first.status_code == 201
        entry_ids.append(first.json()["id"])
        again = await client.post(f"/tracker/items/{item_id}/diary-entry")
        assert again.json()["id"] == entry_ids[0]
        entry = (await diary_http.get(f"/diary/entries/{entry_ids[0]}")).json()
        # Дату окончания ставит приложение по текущему дню, запись дневника — за этот день
        finished_at = (await client.get(f"/tracker/items/{item_id}")).json()["finished_at"]
        assert entry["entry_date"] == finished_at
        assert entry["title"] == "Посмотрела фильм «Сталкер»"
        assert "Режиссёр: Андрей Тарковский" in entry["text"] and "Вау" in entry["text"]
        assert [photo["caption"] for photo in entry["photos"]] == ["Зона"]

        # Фоновая сверка при недоступном дневнике не падает и не теряет ссылку
        async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as offline:
            app.state.diary_writer = diary_writer(engine, files, HttpDiary(offline, "http://d"))
            postponed = await client.post("/tracker/diary-links/sync")
        app.state.diary_writer = online
        assert postponed.status_code == 200 and postponed.json() == {"cleared": 0}
        linked = (await client.get(f"/tracker/items/{item_id}")).json()["diary_entry_id"]
        assert linked == entry_ids[0]

        await diary_http.post("/diary/entries/bulk-delete", json=entry_ids)
        synced = await client.post("/tracker/diary-links/sync")
        assert synced.json() == {"cleared": 1}
        assert (await client.get(f"/tracker/items/{item_id}")).json()["diary_entry_id"] is None
        assert (await client.post("/tracker/diary-links/sync")).json() == {"cleared": 0}
        renewed = await client.post(f"/tracker/items/{item_id}/diary-entry")
        assert renewed.status_code == 201 and renewed.json()["id"] != entry_ids[0]
        entry_ids.append(renewed.json()["id"])

        # Удалённую без сверки запись трекер заметит при догрузке кадров и создаст новую
        await diary_http.post("/diary/entries/bulk-delete", json=[entry_ids[-1]])
        recreated = await client.post(f"/tracker/items/{item_id}/diary-entry")
        assert recreated.status_code == 201 and recreated.json()["id"] not in entry_ids
        entry_ids.append(recreated.json()["id"])
    finally:
        app.state.diary_writer = None
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await diary_http.post("/diary/entries/bulk-delete", json=entry_ids)
        await engine.dispose()


@pytest.mark.anyio
async def test_quote_diary_entry_on_request(client, diary_http, tmp_path):
    """
    Цитата уходит в дневник отдельной записью один раз и снова после удаления записи
    """
    assert (await client.post(f"/tracker/quotes/{uuid4()}/diary-entry")).status_code == 503
    engine = DatabaseEngine(database_url())
    app.state.diary_writer = diary_writer(
        engine, LocalFileStorage(tmp_path), HttpDiary(diary_http, "http://diary")
    )
    created = await client.post(
        "/tracker/items",
        json={"kind": "book", "title": "Пикник на обочине", "status": "in_progress"},
    )
    item_id = created.json()["id"]
    entry_ids: list[str] = []
    try:
        added = await client.post(
            f"/tracker/items/{item_id}/quotes",
            json={"text": "Счастье для всех, даром", "source": "Рэдрик"},
        )
        quote_id = added.json()["id"]
        other = await client.post(f"/tracker/items/{item_id}/quotes", json={"text": "Зона"})
        missing = await client.post(f"/tracker/quotes/{uuid4()}/diary-entry")
        assert missing.status_code == 404

        # Позиция ещё в процессе: цитату записать можно, в отличие от самой позиции
        first = await client.post(f"/tracker/quotes/{quote_id}/diary-entry")
        assert first.status_code == 201
        entry_ids.append(first.json()["id"])
        again = await client.post(f"/tracker/quotes/{quote_id}/diary-entry")
        assert again.json()["id"] == entry_ids[0]
        entry = (await diary_http.get(f"/diary/entries/{entry_ids[0]}")).json()
        assert entry["entry_date"] == TODAY.isoformat()
        templates = (await diary_http.get("/diary/templates")).json()
        quote_type = next(template for template in templates if template["display"] == "quote")
        assert entry["template_id"] == quote_type["id_"] and not entry["title"]
        assert entry["text"] == "Счастье для всех, даром"
        assert entry["values"] == {"source": "Пикник на обочине, Рэдрик"}
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert [quote["diary_entry_id"] for quote in item["quotes"]] == [entry_ids[0], None]
        assert item["diary_entry_id"] is None

        await diary_http.post("/diary/entries/bulk-delete", json=entry_ids)
        assert (await client.post("/tracker/diary-links/sync")).json() == {"cleared": 1}
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert item["quotes"][0]["diary_entry_id"] is None
        renewed = await client.post(f"/tracker/quotes/{quote_id}/diary-entry")
        assert renewed.status_code == 201 and renewed.json()["id"] != entry_ids[0]
        entry_ids.append(renewed.json()["id"])

        # Удалённую без сверки запись трекер заметит и создаст новую
        await diary_http.post("/diary/entries/bulk-delete", json=[entry_ids[-1]])
        recreated = await client.post(f"/tracker/quotes/{quote_id}/diary-entry")
        assert recreated.status_code == 201 and recreated.json()["id"] not in entry_ids
        entry_ids.append(recreated.json()["id"])

        other_entry = await client.post(f"/tracker/quotes/{other.json()['id']}/diary-entry")
        entry_ids.append(other_entry.json()["id"])
        assert (await diary_http.get(f"/diary/entries/{entry_ids[-1]}")).json()["text"] == "Зона"
    finally:
        app.state.diary_writer = None
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await diary_http.post("/diary/entries/bulk-delete", json=entry_ids)
        await engine.dispose()


@pytest.mark.anyio
async def test_import_large_shelf_in_batches(tmp_path):
    """
    Импорт больше предела параметров одного запроса PostgreSQL проходит пачками
    """
    engine = DatabaseEngine(database_url())
    service = tracker_service(engine, LocalFileStorage(tmp_path / "tracker"))
    books = [
        ImportedItem(
            kind=TitleKind.BOOK,
            title=f"Книга {number}",
            status=TrackStatus.COMPLETED,
            creator="Автор",
            rating=8,
            finished_at=TODAY,
            import_key=f"test-batch:{number}",
        )
        for number in range(2500)
    ]
    try:
        first = await service.import_items(books)
        again = await service.import_items(books)
        assert (first.created, first.skipped) == (2500, 0)
        assert (again.created, again.skipped) == (0, 2500)
    finally:
        async with engine.transaction() as session:
            await session.execute(
                delete(TrackedItem).where(TrackedItem.import_key.startswith("test-batch:"))
            )
        await engine.dispose()


@pytest.mark.anyio
async def test_creators_for_suggestions(client):
    """
    Авторы для подсказок: только своего вида, без пустых, частые первыми и без повторов
    """
    ids = [
        (await client.post("/tracker/items", json={"kind": kind, "title": title, **extra})).json()[
            "id"
        ]
        for kind, title, extra in [
            ("movie", "QA Сталкер", {"creator": "QA Тарковский"}),
            ("movie", "QA Зеркало", {"creator": "QA Тарковский"}),
            ("movie", "QA Амели", {"creator": "QA Жене"}),
            ("movie", "QA Без режиссёра", {}),
            ("book", "QA Роман", {"creator": "QA Булгаков"}),
        ]
    ]
    try:
        movies = (await client.get("/tracker/creators", params={"kind": "movie"})).json()
        mine = [creator for creator in movies if creator.startswith("QA ")]
        assert mine == ["QA Тарковский", "QA Жене"]
        everyone = (await client.get("/tracker/creators")).json()
        assert "QA Булгаков" in everyone
    finally:
        await client.post("/tracker/items/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_items_by_ids(client):
    """
    По списку UUID приходят только эти позиции, удалённых нет, лишнее число UUID отклоняется
    """
    ids = [
        (await client.post("/tracker/items", json={"kind": "book", "title": title})).json()["id"]
        for title in ("QA Бесы", "QA Идиот", "QA Подросток")
    ]
    try:
        found = await client.get("/tracker/items", params={"ids": [*ids[:2], str(uuid4())]})
        assert {item["id_"] for item in found.json()["items"]} == set(ids[:2])
        excess = await client.get("/tracker/items", params={"ids": [str(uuid4())] * 101})
        assert excess.status_code == 422
    finally:
        await client.post("/tracker/items/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_sort_by_creator_puts_unknown_last(client):
    """
    По автору сначала идут позиции с автором по алфавиту, без автора — в конце
    """
    ids = [
        (
            await client.post("/tracker/items", json={"kind": "book", "title": title, **extra})
        ).json()["id"]
        for title, extra in [
            ("QA без автора", {}),
            ("QA Эко", {"creator": "Эко"}),
            ("QA Акутагава", {"creator": "Акутагава"}),
        ]
    ]
    try:
        page = (
            await client.get(
                "/tracker/items",
                params={"sort_by": "creator", "search": "QA ", "limit": 2},
            )
        ).json()
        rest = (
            await client.get(
                "/tracker/items",
                params={"sort_by": "creator", "search": "QA ", "cursor": page["next_cursor"]},
            )
        ).json()
        titles = [item["title"] for item in page["items"] + rest["items"]]
        assert titles == ["QA Акутагава", "QA Эко", "QA без автора"]
    finally:
        await client.post("/tracker/items/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_playlist_progress(client):
    """
    Плейлист хранит канал, ссылку, ролик, на котором остановилась, и число роликов
    """
    created = await client.post(
        "/tracker/items",
        json={
            "kind": "playlist",
            "title": "QA Прохождение",
            "status": "in_progress",
            "creator": "QA Канал",
            "url": "https://www.youtube.com/playlist?list=PLqa",
            "progress": 7,
            "progress_total": 40,
        },
    )
    assert created.status_code == 201
    item_id = created.json()["id"]
    try:
        await client.patch(f"/tracker/items/{item_id}", json={"progress": 8})
        found = await client.get("/tracker/items", params={"kind": "playlist"})
        [item] = [entry for entry in found.json()["items"] if entry["id_"] == item_id]
        assert (item["progress"], item["progress_total"], item["creator"]) == (8, 40, "QA Канал")
        assert item["started_at"] == local_today()
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


def test_post_draft_plan_takes_facts_and_note_lines():
    """
    Сведения позиции и строки заметок становятся пунктами плана, а не текстом поста
    """
    item = FinishedItem(
        kind=TitleKind.GAME,
        title="Disco Elysium",
        rating=10,
        creator="ZA/UM",
        year=2019,
        genres=["RPG"],
        platform=None,
        comment="Первая <мысль>\n  продолжение \n\nВторая",
        finished_at=None,
        images=[],
    )
    assert draft_plan(item) == [
        "Разработчик: ZA/UM",
        "Год: 2019",
        "Жанры: RPG",
        "Оценка: 10/10",
        "Первая <мысль>",
        "продолжение",
        "Вторая",
    ]


def test_post_draft_plan_fits_publication_limits():
    """
    План не длиннее лимитов Publications: лишние пункты отбрасываются, длинные обрезаются
    """
    item = FinishedItem(
        kind=TitleKind.BOOK,
        title="Война и мир",
        rating=None,
        creator=None,
        year=None,
        genres=[],
        platform=None,
        comment="\n".join(["слово " * 500] * 300),
        finished_at=None,
        images=[],
    )
    plan = draft_plan(item)
    assert len(plan) == PLAN_POINTS
    assert all(len(point) == POINT_LENGTH and point.endswith("…") for point in plan)


@pytest.mark.anyio
async def test_publications_client_sends_plan():
    """
    Заготовка уходит в Publications с планом из пунктов и без текста
    """
    sent: list[dict] = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(201, json={"id": str(uuid4())})

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        await HttpPublications(http, "http://p").create_draft("Сталкер", ["Год: 1979"], "tracker:1")
    assert sent == [
        {"title": "Сталкер", "plan": [{"text": "Год: 1979"}], "source_key": "tracker:1"}
    ]


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("status", "error"),
    [
        (413, IllustrationRejectedError),
        (415, IllustrationRejectedError),
        (422, IllustrationRejectedError),
    ],
)
async def test_publications_client_tells_rejected_image_apart(tmp_path, status, error):
    """
    Отказ в картинке не выдаётся за недоступность Publications
    """
    image = tmp_path / "cover.png"
    image.write_bytes(PNG)
    content = StoredContent(image, "image/png")
    transport = httpx.MockTransport(lambda request: httpx.Response(status, json={}))
    async with httpx.AsyncClient(transport=transport) as http:
        with pytest.raises(error):
            await HttpPublications(http, "http://p").add_illustration(
                uuid4(), content, None, "tracker-image:1"
            )


@dataclass
class RecordingDrafts:
    """
    Publications в памяти, который отклоняет кадры с заданными подписями
    """

    rejected: set[str]
    publication_id: UUID = field(default_factory=uuid4)
    added: list[str | None] = field(default_factory=list)
    quotes: list[str] = field(default_factory=list)

    async def create_draft(self, title: str, plan, source_key: str, *, source_type: str) -> UUID:
        """
        Вернуть одну и ту же заготовку
        """
        return self.publication_id

    async def add_illustration(self, publication_id, content, caption, source_key):
        """
        Отклонить кадр из списка или запомнить его подпись
        """
        if caption in self.rejected:
            raise IllustrationRejectedError(publication_id)
        self.added.append(caption)

    async def add_quote(self, publication_id, text, source, source_key):
        """
        Запомнить перенесённую цитату
        """
        self.quotes.append(text)

    async def existing(self, publication_ids):
        """
        Все заготовки на месте
        """
        return set(publication_ids)


@pytest.mark.anyio
async def test_publication_draft_skips_rejected_image(client, tmp_path):
    """
    Кадр, который Publications не принял, пропускается, а заготовка всё равно создаётся
    """
    engine = DatabaseEngine(database_url())
    drafts = RecordingDrafts(rejected={"Огромный"})
    app.state.post_drafter = PostDrafter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        drafts,
        LocalFileStorage(tmp_path),
    )
    created = await client.post("/tracker/items", json={"kind": "movie", "title": "Солярис"})
    item_id = created.json()["id"]
    try:
        for caption in ("Огромный", "Кадр"):
            await client.post(
                f"/tracker/items/{item_id}/images",
                files={"file": ("frame.png", png(caption), "image/png")},
                data={"caption": caption},
            )
        response = await client.post(f"/tracker/items/{item_id}/publication-draft")
        assert response.status_code == 201
        assert response.json()["id"] == str(drafts.publication_id)
        assert drafts.added == ["Кадр"]
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert item["publication_id"] == str(drafts.publication_id)
    finally:
        app.state.post_drafter = None
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await engine.dispose()


@pytest.mark.anyio
async def test_publication_draft_transfers_all_images(client, tmp_path):
    """
    В заготовку уходят все кадры позиции по порядку, даже больше одного альбома Telegram
    """
    engine = DatabaseEngine(database_url())
    drafts = RecordingDrafts(rejected=set())
    app.state.post_drafter = PostDrafter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        drafts,
        LocalFileStorage(tmp_path),
    )
    created = await client.post("/tracker/items", json={"kind": "series", "title": "Твин Пикс"})
    item_id = created.json()["id"]
    captions = [f"Кадр {number}" for number in range(1, 13)]
    try:
        for caption in captions:
            await client.post(
                f"/tracker/items/{item_id}/images",
                files={"file": ("frame.png", png(caption), "image/png")},
                data={"caption": caption},
            )
        response = await client.post(f"/tracker/items/{item_id}/publication-draft")
        assert response.status_code == 201
        assert drafts.added == captions
    finally:
        app.state.post_drafter = None
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await engine.dispose()


@pytest.mark.anyio
async def test_item_quotes(client):
    """
    Цитаты добавляются в конец позиции, правятся, удаляются и уходят вместе с ней
    """
    created = await client.post("/tracker/items", json={"kind": "movie", "title": "Сталкер"})
    item_id = created.json()["id"]
    try:
        first = await client.post(
            f"/tracker/items/{item_id}/quotes",
            json={"text": "  Пусть исполнится то, что задумано  ", "source": "Сталкер"},
        )
        assert first.status_code == 201
        second = await client.post(f"/tracker/items/{item_id}/quotes", json={"text": "Зона"})
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert [(q["text"], q["source"], q["position"]) for q in item["quotes"]] == [
            ("Пусть исполнится то, что задумано", "Сталкер", 0),
            ("Зона", None, 1),
        ]

        quote_id = second.json()["id"]
        changed = await client.patch(
            f"/tracker/quotes/{quote_id}", json={"text": "Зона — это система ловушек"}
        )
        assert changed.status_code == 200
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert item["quotes"][1]["text"] == "Зона — это система ловушек"
        assert (await client.delete(f"/tracker/quotes/{quote_id}")).status_code == 200
        assert (await client.delete(f"/tracker/quotes/{quote_id}")).status_code == 404
        assert (await client.patch(f"/tracker/quotes/{uuid4()}", json={})).status_code == 404

        blank = await client.post(f"/tracker/items/{item_id}/quotes", json={"text": "   "})
        assert blank.status_code == 422
        long = await client.post(f"/tracker/items/{item_id}/quotes", json={"text": "я" * 5001})
        assert long.status_code == 422
        missing = await client.post(f"/tracker/items/{uuid4()}/quotes", json={"text": "Цитата"})
        assert missing.status_code == 404
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
    assert (await client.get(f"/tracker/items/{item_id}")).status_code == 404


@pytest.fixture
async def publications_http(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить настоящее приложение Publications без дневника и отдать клиент к нему
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "publications"))
    monkeypatch.setenv("CREDENTIALS_URL", "")
    monkeypatch.delenv("DIARY_URL", raising=False)
    async with (
        publications_app.router.lifespan_context(publications_app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=publications_app), base_url="http://publications"
        ) as http,
    ):
        yield http


@pytest.mark.anyio
async def test_publication_draft_from_item(client, publications_http, tmp_path):
    """
    Создать заготовку поста с планом из сведений и мыслей, с кадрами, один раз и пересоздать
    после удаления
    """
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(tmp_path)
    app.state.post_drafter = PostDrafter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        HttpPublications(publications_http, "http://publications"),
        files,
    )
    created = await client.post(
        "/tracker/items",
        json={"kind": "book", "title": "Пикник на обочине", "creator": "Стругацкие"},
    )
    item_id = created.json()["id"]
    drafts: list[str] = []
    try:
        assert (await client.get("/tracker/features")).json()["publications"] is True
        await client.patch(
            f"/tracker/items/{item_id}",
            json={"status": "completed", "rating": 9, "comment": "Зона"},
        )
        for caption in ("Обложка", None):
            await client.post(
                f"/tracker/items/{item_id}/images",
                files={"file": ("cover.png", png(str(caption)), "image/png")},
                data={"caption": caption} if caption else None,
            )
        for text, source in (("Счастье для всех, даром", "Рэдрик"), ("Зона", None)):
            await client.post(
                f"/tracker/items/{item_id}/quotes", json={"text": text, "source": source}
            )
        first = await client.post(f"/tracker/items/{item_id}/publication-draft")
        assert first.status_code == 201
        drafts.append(first.json()["id"])
        draft = (await publications_http.get(f"/publications/{drafts[0]}")).json()
        assert draft["title"] == "Пикник на обочине" and draft["status"] == "draft"
        assert draft["source_type"] == "book"
        # Сведения и заметки уходят в план, а текст поста остаётся автору
        assert draft["text"] == ""
        assert draft["plan"] == [
            {"text": "Автор: Стругацкие", "done": False},
            {"text": "Оценка: 9/10", "done": False},
            {"text": "Зона", "done": False},
        ]
        assert [image["caption"] for image in draft["illustrations"]] == ["Обложка", None]
        assert [(quote["text"], quote["source"]) for quote in draft["quotes"]] == [
            ("Счастье для всех, даром", "Рэдрик"),
            ("Зона", None),
        ]
        assert (await client.get(f"/tracker/items/{item_id}")).json()["publication_id"] == drafts[0]

        await publications_http.delete(
            f"/publications/illustrations/{draft['illustrations'][1]['id_']}"
        )
        again = await client.post(f"/tracker/items/{item_id}/publication-draft")
        assert again.json()["id"] == drafts[0]
        kept = (await publications_http.get(f"/publications/{drafts[0]}")).json()
        assert len(kept["illustrations"]) == 1 and len(kept["quotes"]) == 2

        # Вид позиции сменили: сверка исправляет его у поста, не поднимая пост в списке
        await client.patch(f"/tracker/items/{item_id}", json={"kind": "audiobook"})
        for retyped in (1, 0):
            synced = await client.post("/tracker/publication-links/sync")
            assert synced.json() == {"cleared": 0, "retyped": retyped}
        relabelled = (await publications_http.get(f"/publications/{drafts[0]}")).json()
        assert relabelled["source_type"] == "audiobook"
        assert relabelled["updated_at"] == kept["updated_at"]

        await publications_http.post("/publications/bulk-delete", json=drafts)
        assert (await client.post("/tracker/publication-links/sync")).json() == {
            "cleared": 1,
            "retyped": 0,
        }
        assert (await client.get(f"/tracker/items/{item_id}")).json()["publication_id"] is None
        renewed = await client.post(f"/tracker/items/{item_id}/publication-draft")
        drafts.append(renewed.json()["id"])
        assert drafts[1] != drafts[0]
        fresh = (await publications_http.get(f"/publications/{drafts[1]}")).json()
        assert len(fresh["illustrations"]) == 2 and len(fresh["quotes"]) == 2

        attempts: list[str] = []

        def refuse(request: httpx.Request) -> httpx.Response:
            attempts.append(request.url.path)
            raise httpx.ConnectError("нет связи", request=request)

        async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as offline:
            app.state.post_drafter = PostDrafter(
                engine,
                cast(Callable[[AsyncSession], Items], ItemRepository),
                HttpPublications(offline, "http://p"),
                files,
            )
            refused = await client.post(f"/tracker/items/{item_id}/publication-draft")
            assert refused.status_code == 503
            missing = await client.post(f"/tracker/items/{uuid4()}/publication-draft")
            assert missing.status_code == 404
            # Фоновая сверка при недоступных публикациях не падает, не теряет ссылку
            # и не обращается к ним второй раз
            attempts.clear()
            postponed = await client.post("/tracker/publication-links/sync")
            assert postponed.status_code == 200 and postponed.json() == {"cleared": 0, "retyped": 0}
            assert attempts == ["/publications/existing"]
            linked = (await client.get(f"/tracker/items/{item_id}")).json()["publication_id"]
            assert linked == drafts[1]
        app.state.post_drafter = None
        disabled = await client.post(f"/tracker/items/{item_id}/publication-draft")
        assert disabled.status_code == 503
        assert (await client.post("/tracker/publication-links/sync")).status_code == 503
    finally:
        app.state.post_drafter = None
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await publications_http.post("/publications/bulk-delete", json=drafts)
        await engine.dispose()


@pytest.mark.anyio
async def test_restart_keeps_whole_past_pass(client):
    """
    Повтор сохраняет в истории все поля прошлого раза и возвращает позицию в процесс
    """
    past = {
        "status": "completed",
        "rating": 7,
        "comment": "Местами затянуто",
        "started_at": "2020-01-10",
        "finished_at": "2020-02-01",
        "season": None,
        "progress": 480,
        "progress_total": 480,
        "platform": "Бумага",
        "url": "https://example.com/master/",
        "recommended_by": "Мама",
    }
    created = await client.post(
        "/tracker/items", json={"kind": "book", "title": "Мастер и Маргарита", **past}
    )
    item_id = created.json()["id"]
    try:
        first = await client.post(f"/tracker/items/{item_id}/restart")
        assert first.status_code == 201
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert item["status"] == "in_progress"
        assert item["started_at"] == local_today()
        assert (item["finished_at"], item["comment"], item["progress"]) == (None, None, None)
        assert (item["rating"], item["progress_total"], item["platform"]) == (7, 480, "Бумага")
        [record] = item["passes"]
        assert record["id_"] == first.json()["id"]
        assert record | past == record
        assert (record["diary_entry_id"], record["publication_id"]) == (None, None)

        # Уже в процессе: повторный клик вторую запись истории не создаёт
        again = await client.post(f"/tracker/items/{item_id}/restart")
        assert again.status_code == 409
        assert again.json()["detail"] == "Начать заново можно только завершённое или брошенное"

        await client.patch(
            f"/tracker/items/{item_id}",
            json={"status": "dropped", "rating": 10, "comment": "Теперь шедевр"},
        )
        assert (await client.post(f"/tracker/items/{item_id}/restart")).status_code == 201
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert [(p["status"], p["rating"], p["comment"]) for p in item["passes"]] == [
            ("completed", 7, "Местами затянуто"),
            ("dropped", 10, "Теперь шедевр"),
        ]

        missing = await client.post(f"/tracker/items/{uuid4()}/restart")
        assert missing.status_code == 404
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_restart_keeps_diary_entry_and_post(client, diary_http, publications_http, tmp_path):
    """
    Запись дневника и заготовка прошлого раза остаются в истории, новый раз получает свои
    """
    engine = DatabaseEngine(database_url())
    files = LocalFileStorage(tmp_path)
    app.state.diary_writer = diary_writer(engine, files, HttpDiary(diary_http, "http://diary"))
    app.state.post_drafter = PostDrafter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        HttpPublications(publications_http, "http://publications"),
        files,
    )
    created = await client.post(
        "/tracker/items",
        json={"kind": "movie", "title": "Солярис", "status": "completed", "rating": 8},
    )
    item_id = created.json()["id"]
    entries: list[str] = []
    drafts: list[str] = []
    try:
        for _ in range(2):
            entry = await client.post(f"/tracker/items/{item_id}/diary-entry")
            draft = await client.post(f"/tracker/items/{item_id}/publication-draft")
            entries.append(entry.json()["id"])
            drafts.append(draft.json()["id"])
            assert (await client.post(f"/tracker/items/{item_id}/restart")).status_code == 201
            item = (await client.get(f"/tracker/items/{item_id}")).json()
            assert (item["diary_entry_id"], item["publication_id"]) == (None, None)
            await client.patch(f"/tracker/items/{item_id}", json={"status": "completed"})

        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert [(p["diary_entry_id"], p["publication_id"]) for p in item["passes"]] == list(
            zip(entries, drafts, strict=True)
        )
        assert len(set(entries)) == len(set(drafts)) == 2

        # Сверка чистит ссылки прошлых разов на удалённое в дневнике и публикациях
        await diary_http.post("/diary/entries/bulk-delete", json=[entries[0]])
        assert (await client.post("/tracker/diary-links/sync")).json() == {"cleared": 1}
        # Вид получают посты и о нынешнем, и о прошлом разе
        await publications_http.post(
            "/publications/source-types", json=dict.fromkeys(drafts, "movie")
        )
        await client.patch(f"/tracker/items/{item_id}", json={"kind": "cartoon"})
        assert (await client.post("/tracker/publication-links/sync")).json() == {
            "cleared": 0,
            "retyped": len(drafts),
        }

        await publications_http.post("/publications/bulk-delete", json=[drafts[0]])
        assert (await client.post("/tracker/publication-links/sync")).json() == {
            "cleared": 1,
            "retyped": 0,
        }
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert [(p["diary_entry_id"], p["publication_id"]) for p in item["passes"]] == [
            (None, None),
            (entries[1], drafts[1]),
        ]
    finally:
        app.state.diary_writer = None
        app.state.post_drafter = None
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await diary_http.post("/diary/entries/bulk-delete", json=entries)
        await publications_http.post("/publications/bulk-delete", json=drafts)
        await engine.dispose()


# 21:39 по UTC — уже 00:39 следующего дня по Москве: контейнер и пользователь в разных сутках
LATE_UTC = datetime(2026, 12, 21, 21, 39, tzinfo=UTC)


class LateEvening(datetime):
    """
    Часы, на которых 21 декабря 21:39 по UTC
    """

    @classmethod
    def now(cls, tz: tzinfo | None = None) -> datetime:
        """
        Текущий момент LATE_UTC в запрошенном поясе
        """
        return LATE_UTC.astimezone(tz)


@pytest.mark.anyio
async def test_restart_after_local_midnight_starts_today(client, monkeypatch):
    """
    После полуночи по местному времени новый раз начинается сегодня, а не вчера по UTC
    """
    monkeypatch.setattr(clock, "datetime", LateEvening)
    created = await client.post(
        "/tracker/items", json={"kind": "book", "title": "Ночная книга", "status": "completed"}
    )
    item_id = created.json()["id"]
    try:
        # Без TRACKER_TIMEZONE «сегодня» считается по Москве, а не по UTC контейнера
        assert (await client.get(f"/tracker/items/{item_id}")).json()["finished_at"] == (
            "2026-12-22"
        )
        await client.post(f"/tracker/items/{item_id}/restart")
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert item["started_at"] == "2026-12-22"
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_item_notes(client):
    """
    Заметки идут в порядке записи, правятся, удаляются и уходят вместе с позицией
    """
    created = await client.post("/tracker/items", json={"kind": "book", "title": "Бесы"})
    item_id = created.json()["id"]
    url = f"/tracker/items/{item_id}"
    try:
        first = await client.post(f"{url}/notes", json={"text": "  Много героев \n Ставрогин  "})
        assert first.status_code == 201
        second = await client.post(f"{url}/notes", json={"text": "Глава с Тихоном"})
        notes = (await client.get(url)).json()["notes"]
        assert [note["text"] for note in notes] == [
            "Много героев \n Ставрогин",
            "Глава с Тихоном",
        ]

        note_url = f"/tracker/notes/{first.json()['id']}"
        assert (await client.patch(note_url, json={"text": "Герои"})).status_code == 200
        assert (await client.patch(note_url, json={"text": " "})).status_code == 422
        # Правка не переставляет заметку в конец
        notes = (await client.get(url)).json()["notes"]
        assert [note["text"] for note in notes] == ["Герои", "Глава с Тихоном"]

        assert (await client.delete(note_url)).status_code == 200
        assert (await client.delete(note_url)).status_code == 404
        assert (await client.patch(note_url, json={"text": "Нет"})).status_code == 404
        long = await client.post(f"{url}/notes", json={"text": "я" * 10001})
        assert long.status_code == 422
        missing = await client.post(f"/tracker/items/{uuid4()}/notes", json={"text": "Мысль"})
        assert missing.status_code == 404
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
    gone = await client.patch(f"/tracker/notes/{second.json()['id']}", json={"text": "Нет"})
    assert gone.status_code == 404


@pytest.fixture
async def post_links(client, publications_http, tmp_path):
    """
    Подключить к трекеру настоящие Publications: заготовки и перенос материалов в обе стороны
    """
    engine = DatabaseEngine(database_url())
    publications = HttpPublications(publications_http, "http://publications")
    app.state.post_drafter = PostDrafter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        publications,
        LocalFileStorage(tmp_path),
    )
    app.state.material_sync = MaterialSync(
        engine, material_stores, publications, app.state.tracker_service
    )
    app.state.material_delivery = MaterialDelivery(
        engine, material_stores, publications, LocalFileStorage(tmp_path)
    )
    yield
    app.state.post_drafter = None
    app.state.material_sync = None
    app.state.material_delivery = None
    await engine.dispose()


async def add_research(http: httpx.AsyncClient, publication_id: str, plan: list[str]) -> None:
    """
    Дополнить публикацию как при работе над постом: картинка, цитата и пункты плана
    """
    url = f"/publications/{publication_id}"
    await http.post(
        f"{url}/illustrations",
        files={"file": ("still.png", png("Находка"), "image/png")},
        data={"caption": "Находка"},
    )
    await http.post(f"{url}/quotes", json={"text": "Новая цитата", "source": "Интервью"})
    current = (await http.get(url)).json()["plan"]
    await http.patch(url, json={"plan": [*current, *({"text": text} for text in plan)]})


@pytest.mark.anyio
async def test_publication_materials_return_to_item(
    client, publications_http, post_links, monkeypatch
):
    """
    Новое из публикации показывается, выбранное попадает в позицию, повтор не даёт дублей
    """
    created = await client.post(
        "/tracker/items",
        json={"kind": "movie", "title": "Сталкер", "creator": "Тарковский", "comment": "Зона"},
    )
    item_id = created.json()["id"]
    item_url = f"/tracker/items/{item_id}"
    await client.post(
        f"{item_url}/images", files={"file": ("cover.png", png("Обложка"), "image/png")}
    )
    await client.post(f"{item_url}/quotes", json={"text": "Счастье для всех"})
    post_id = (await client.post(f"{item_url}/publication-draft")).json()["id"]
    url = f"/tracker/publications/{post_id}/materials"
    try:
        # Перенесённое из самой позиции новым не считается, в том числе сведения в плане
        downloads: list[UUID] = []
        download = HttpPublications.illustration_content

        async def counted(self: HttpPublications, illustration_id: UUID) -> bytes:
            downloads.append(illustration_id)
            return await download(self, illustration_id)

        monkeypatch.setattr(HttpPublications, "illustration_content", counted)
        untouched = (await client.get(url)).json()
        assert downloads == []
        assert untouched == {
            "item_id": item_id,
            "item_title": "Сталкер",
            "past_pass": None,
            "images": [],
            "quotes": [],
            "notes": [],
        }

        await add_research(publications_http, post_id, ["Снимали дважды", "зона", "Вступление"])
        # Файл того же размера, что и обложка, но другой: различает только содержимое
        await publications_http.post(
            f"/publications/{post_id}/illustrations",
            files={"file": ("same-size.png", png("Обложкб"), "image/png")},
        )
        fresh = (await client.get(url)).json()
        assert [image["caption"] for image in fresh["images"]] == ["Находка", None]
        assert [quote["text"] for quote in fresh["quotes"]] == ["Новая цитата"]
        assert fresh["notes"] == ["Снимали дважды", "Вступление"]

        chosen = {
            "images": [fresh["images"][0]["id_"], str(uuid4())],
            "quotes": [fresh["quotes"][0]["id_"]],
            "notes": ["Снимали дважды", "Такого в плане нет"],
        }
        added = await client.post(url, json=chosen)
        assert added.status_code == 200
        assert added.json() == {"images": 1, "quotes": 1, "notes": 1, "rejected": 0}
        repeated = await client.post(url, json=chosen)
        assert repeated.json() == {"images": 0, "quotes": 0, "notes": 0, "rejected": 0}

        item = (await client.get(item_url)).json()
        assert [image["caption"] for image in item["images"]] == [None, "Находка"]
        assert [(quote["text"], quote["source"]) for quote in item["quotes"]] == [
            ("Счастье для всех", None),
            ("Новая цитата", "Интервью"),
        ]
        assert item["comment"] == "Зона\nСнимали дважды"
        left = (await client.get(url)).json()
        assert (len(left["images"]), left["quotes"], left["notes"]) == (1, [], ["Вступление"])
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await publications_http.post("/publications/bulk-delete", json=[post_id])


@pytest.mark.anyio
async def test_publication_notes_return_to_their_pass(client, publications_http, post_links):
    """
    Заметки поста о прошлом разе попадают в мысли того раза, а не нынешнего
    """
    created = await client.post(
        "/tracker/items",
        json={
            "kind": "game",
            "title": "Бесы",
            "status": "completed",
            "rating": 7,
            "platform": "PC",
        },
    )
    item_id = created.json()["id"]
    post_id = (await client.post(f"/tracker/items/{item_id}/publication-draft")).json()["id"]
    try:
        await client.post(f"/tracker/items/{item_id}/restart")
        await client.patch(
            f"/tracker/items/{item_id}",
            json={"rating": 9, "platform": "PS5", "comment": "Общая мысль"},
        )
        await add_research(publications_http, post_id, ["Глава с Тихоном", "Общая мысль"])
        url = f"/tracker/publications/{post_id}/materials"
        # Оценка и платформа того раза — не новое, а мысль нынешнего раза в тот ещё не записана
        fresh = (await client.get(url)).json()
        assert fresh["notes"] == ["Глава с Тихоном", "Общая мысль"]
        assert fresh["past_pass"] == 1
        added = await client.post(url, json={"notes": ["Глава с Тихоном"]})
        assert added.json() == {"images": 0, "quotes": 0, "notes": 1, "rejected": 0}
        item = (await client.get(f"/tracker/items/{item_id}")).json()
        assert item["comment"] == "Общая мысль"
        assert [record["comment"] for record in item["passes"]] == ["Глава с Тихоном"]
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await publications_http.post("/publications/bulk-delete", json=[post_id])


@pytest.mark.anyio
async def test_publication_materials_skip_rejected_image(client, publications_http, post_links):
    """
    Картинка больше предела трекера пропускается, остальное переносится
    """
    created = await client.post("/tracker/items", json={"kind": "movie", "title": "Зеркало"})
    item_id = created.json()["id"]
    post_id = (await client.post(f"/tracker/items/{item_id}/publication-draft")).json()["id"]
    url = f"/tracker/publications/{post_id}/materials"
    try:
        for seed in ("я" * 1024, "Кадр"):
            await publications_http.post(
                f"/publications/{post_id}/illustrations",
                files={"file": ("still.png", png(seed), "image/png")},
            )
        images = [image["id_"] for image in (await client.get(url)).json()["images"]]
        added = await client.post(url, json={"images": images})
        assert added.json() == {"images": 1, "quotes": 0, "notes": 0, "rejected": 1}
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await publications_http.post("/publications/bulk-delete", json=[post_id])


@pytest.mark.anyio
async def test_publication_materials_errors(client, publications_http, post_links):
    """
    Своя публикация, удалённая позиция, нет публикации и нет связи различаются в ответах
    """
    own = (await publications_http.post("/publications", json={"title": "Своя"})).json()["id"]
    orphan = await publications_http.post(
        "/publications", json={"title": "Сирота", "source_key": f"tracker:{uuid4()}"}
    )
    posts = [own, orphan.json()["id"]]
    engine = DatabaseEngine(database_url())
    try:
        for post_id, status in ((posts[0], 409), (posts[1], 404), (str(uuid4()), 404)):
            for materials in ("materials", "item-materials"):
                url = f"/tracker/publications/{post_id}/{materials}"
                assert (await client.get(url)).status_code == status
                assert (await client.post(url, json={})).status_code == status

        def refuse(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("нет связи", request=request)

        url = f"/tracker/publications/{own}/materials"
        async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as offline:
            app.state.material_sync = MaterialSync(
                engine,
                material_stores,
                HttpPublications(offline, "http://p"),
                app.state.tracker_service,
            )
            assert (await client.get(url)).status_code == 503
        app.state.material_sync = None
        app.state.material_delivery = None
        assert (await client.get(url)).status_code == 503
        disabled = await client.get(f"/tracker/publications/{own}/item-materials")
        assert disabled.status_code == 503
    finally:
        await publications_http.post("/publications/bulk-delete", json=posts)
        await engine.dispose()


def test_publications_accept_every_tracker_image(monkeypatch):
    """
    Кадр, который принял трекер, помещается и в публикацию: иначе он молча пропадает из заготовки
    """
    monkeypatch.delenv("MAX_IMAGE_BYTES", raising=False)
    monkeypatch.delenv("MAX_ILLUSTRATION_BYTES", raising=False)
    tracker_limit = TrackerConfig.from_env().max_image_bytes
    assert PublicationsConfig.from_env().max_illustration_bytes >= tracker_limit
    # Compose передаёт сервису значения из примера, поэтому предел в нём важнее, чем в коде
    example = (ROOT / "services/publications/.env.example").read_text(encoding="utf-8")
    stand_limit = re.search(r"^MAX_ILLUSTRATION_BYTES=(\d+)$", example, re.MULTILINE)
    assert stand_limit is not None and int(stand_limit[1]) >= tracker_limit


@pytest.mark.anyio
async def test_item_materials_reach_publication(client, publications_http, post_links):
    """
    Новое и пропавшее из публикации показывается, выбранное возвращается в неё без дублей
    """
    created = await client.post(
        "/tracker/items", json={"kind": "book", "title": "Братья Карамазовы", "comment": "Иван"}
    )
    item_id = created.json()["id"]
    item_url = f"/tracker/items/{item_id}"

    async def add_image(seed: str) -> None:
        """
        Прикрепить кадр с подписью к позиции
        """
        await client.post(
            f"{item_url}/images",
            files={"file": ("still.png", png(seed), "image/png")},
            data={"caption": seed},
        )

    await add_image("Орест")
    post_id = (await client.post(f"{item_url}/publication-draft")).json()["id"]
    post_url = f"/publications/{post_id}"
    url = f"/tracker/publications/{post_id}/item-materials"
    try:
        same = (await client.get(url)).json()
        assert (same["images"], same["quotes"], same["notes"]) == ([], [], [])

        # Кадр удалён из поста, а другой добавлен в обе стороны вручную: он не новый
        lost = (await publications_http.get(post_url)).json()["illustrations"][0]["id_"]
        await publications_http.delete(f"/publications/illustrations/{lost}")
        await add_image("Общий")
        await publications_http.post(
            f"{post_url}/illustrations",
            files={"file": ("still.png", png("Общий"), "image/png")},
        )
        await client.post(f"{item_url}/quotes", json={"text": "Красота", "source": "Митя"})
        await client.patch(item_url, json={"comment": "Иван\nАлёша\n\nЧёрт"})

        fresh = (await client.get(url)).json()
        assert (fresh["item_id"], fresh["past_pass"]) == (item_id, None)
        assert [image["caption"] for image in fresh["images"]] == ["Орест"]
        content = await client.get(fresh["images"][0]["content_url"])
        assert content.content == png("Орест")
        assert [quote["text"] for quote in fresh["quotes"]] == ["Красота"]
        assert fresh["notes"] == ["Алёша", "Чёрт"]

        chosen = {
            "images": [fresh["images"][0]["id_"], str(uuid4())],
            "quotes": [fresh["quotes"][0]["id_"]],
            "notes": ["Алёша", "Такого в карточке нет"],
        }
        added = await client.post(url, json=chosen)
        assert added.json() == {"images": 1, "quotes": 1, "notes": 1, "rejected": 0}
        repeated = await client.post(url, json=chosen)
        assert repeated.json() == {"images": 0, "quotes": 0, "notes": 0, "rejected": 0}

        post = (await publications_http.get(post_url)).json()
        assert [image["caption"] for image in post["illustrations"]] == [None, "Орест"]
        assert [(quote["text"], quote["source"]) for quote in post["quotes"]] == [
            ("Красота", "Митя")
        ]
        assert [point["text"] for point in post["plan"]] == ["Иван", "Алёша"]
        assert (await client.get(url)).json()["notes"] == ["Чёрт"]
        # Перенесённое не предлагается обратно
        back = (await client.get(f"/tracker/publications/{post_id}/materials")).json()
        assert (back["images"], back["quotes"], back["notes"]) == ([], [], [])
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await publications_http.post("/publications/bulk-delete", json=[post_id])


@pytest.mark.anyio
async def test_item_materials_count_rejected(client, publications_http, post_links, tmp_path):
    """
    Пропавший файл и заметка сверх плана считаются непринятыми и не мешают цитате; заметки
    берутся из того раза, о котором пост
    """
    created = await client.post(
        "/tracker/items", json={"kind": "game", "title": "Бесы", "status": "completed"}
    )
    item_id = created.json()["id"]
    item_url = f"/tracker/items/{item_id}"
    post_id = (await client.post(f"{item_url}/publication-draft")).json()["id"]
    url = f"/tracker/publications/{post_id}/item-materials"
    try:
        await client.patch(item_url, json={"comment": "Первый раз"})
        await client.post(f"{item_url}/restart")
        await client.patch(item_url, json={"comment": "Второй раз"})
        image = await client.post(
            f"{item_url}/images", files={"file": ("still.png", png("Кадр"), "image/png")}
        )
        (tmp_path / image.json()["id"]).unlink()
        await client.post(f"{item_url}/quotes", json={"text": "Цитата"})
        plan = [{"text": f"Пункт {number}"} for number in range(PLAN_POINTS)]
        await publications_http.patch(f"/publications/{post_id}", json={"plan": plan})

        fresh = (await client.get(url)).json()
        assert (fresh["past_pass"], fresh["notes"]) == (1, ["Первый раз"])
        added = await client.post(
            url,
            json={
                "images": [record["id_"] for record in fresh["images"]],
                "quotes": [record["id_"] for record in fresh["quotes"]],
                "notes": fresh["notes"],
            },
        )
        assert added.json() == {"images": 0, "quotes": 1, "notes": 0, "rejected": 2}
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await publications_http.post("/publications/bulk-delete", json=[post_id])
