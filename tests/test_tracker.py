"""
Проверки правил, импорта LiveLib, API трекера и записей о завершении в дневник
"""

from collections.abc import Callable
from datetime import date
from typing import cast
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.files import LocalFileStorage, UploadRules
from services.diary.main import app as diary_app
from services.tracker.contracts import Images, Items
from services.tracker.db.repository import ImageRepository, ItemRepository
from services.tracker.diary_client import HttpDiary
from services.tracker.diary_note import FinishedItem, NoteImage, diary_note
from services.tracker.diary_sync import DiaryWriter
from services.tracker.enums import TitleKind, TrackStatus
from services.tracker.livelib import month_of, parse_read_shelf
from services.tracker.main import app
from services.tracker.models.item import TrackedItem
from services.tracker.schema.item import (
    CreateItem,
    CreatorStats,
    ImportedItem,
    ItemListQuery,
    UpdateItem,
)
from services.tracker.service import TrackerService
from services.tracker.status_policy import with_status_dates
from services.tracker.top_creators import bayesian_score, top_creators
from tests.postgres import migrate_service

TODAY = date(2026, 12, 15)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32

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
    Собрать заголовок по виду позиции, сведения строками и мысли абзацем
    """
    images = [NoteImage(uuid4(), "image/png", None) for _ in range(5)]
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
    assert note.entry_date == TODAY and len(note.images) == 3
    assert note.text == (
        "Автор: Михаил Шолохов\nГод: 1940\nЖанры: Роман\nОценка: 8/10\n\nСильная книга"
    )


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


@pytest.fixture
async def client(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить приложение Tracker без Diary с временным каталогом файлов
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    monkeypatch.setenv("MAX_IMAGE_BYTES", "1024")
    monkeypatch.delenv("DIARY_URL", raising=False)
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
        today=lambda: TODAY,
    )


def diary_writer(engine: DatabaseEngine, files: LocalFileStorage, diary: HttpDiary) -> DiaryWriter:
    """
    Собрать запись в дневник поверх клиента Diary
    """
    return DiaryWriter(
        engine,
        cast(Callable[[AsyncSession], Items], ItemRepository),
        diary,
        files,
        today=lambda: TODAY,
    )


@pytest.mark.anyio
async def test_diary_entry_needs_connected_diary(client):
    """
    Без Diary кнопки нет: features сообщает об этом, а запрос записи получает 503
    """
    assert (await client.get("/tracker/features")).json() == {"diary": False}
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
        assert (await client.get("/tracker/features")).json() == {"diary": True}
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
        assert entry["entry_date"] == TODAY.isoformat()
        assert entry["title"] == "Посмотрела фильм «Сталкер»"
        assert "Режиссёр: Андрей Тарковский" in entry["text"] and "Вау" in entry["text"]
        assert [photo["caption"] for photo in entry["photos"]] == ["Зона"]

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
        assert item["started_at"] == date.today().isoformat()
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
