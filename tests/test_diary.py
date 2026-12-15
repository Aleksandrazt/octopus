"""
Проверки хранилища изображений и API дневника
"""

import asyncio
import hashlib
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import text

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.files import (
    FileTooLargeError,
    ImageType,
    LocalFileStorage,
    UnsupportedImageError,
    VideoType,
)
from services.diary.contracts import MonthDay
from services.diary.main import app
from services.diary.schema.entry import MAX_TAGS_PER_PHOTO, EntryListQuery, UpdatePhoto
from services.diary.service import anniversary_days, calendar_days, media_rules
from tests.postgres import migrate_service

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 32
MOV = b"\x00\x00\x00\x14ftypqt  " + b"\x00" * 32
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 32
HEIC = b"\x00\x00\x00\x18ftypheic" + b"\x00" * 32


async def chunks(*parts: bytes):
    """
    Отдать байты частями, как при потоковой загрузке
    """
    for part in parts:
        yield part


@pytest.mark.parametrize(
    ("head", "expected"),
    [
        (PNG, ImageType.PNG),
        (JPEG, ImageType.JPEG),
        (b"GIF89a" + b"\x00" * 6, ImageType.GIF),
        (b"RIFF\x00\x00\x00\x00WEBP", ImageType.WEBP),
    ],
)
def test_detect_image_by_signature(head, expected):
    """
    Определить формат по сигнатуре файла
    """
    assert ImageType.detect(head) == expected


@pytest.mark.parametrize(
    ("head", "expected"),
    [
        (PNG, ImageType.PNG),
        (MP4, VideoType.MP4),
        (b"\x00\x00\x00\x20ftypmp42" + b"\x00" * 8, VideoType.MP4),
        (MOV, VideoType.QUICKTIME),
        (WEBM, VideoType.WEBM),
    ],
)
def test_diary_media_rules_detect_photos_and_videos(head, expected):
    """
    Различить фото и видео по сигнатуре, не путая видео MP4 и QuickTime
    """
    assert media_rules(1, 1).detect(head) == expected


@pytest.mark.parametrize("head", [HEIC, b"\x00\x00\x00\x18ftypavif" + b"\x00" * 8, MP4])
def test_photo_rules_reject_videos_and_heic(head):
    """
    Не принять видео за изображение и не принять фото HEIC или AVIF за видео
    """
    with pytest.raises(UnsupportedImageError):
        ImageType.detect(head)
    if head != MP4:
        with pytest.raises(UnsupportedImageError, match="MP4, MOV, WebM"):
            media_rules(1, 1).detect(head)


@pytest.mark.anyio
async def test_storage_applies_size_limit_of_detected_format(tmp_path):
    """
    Ограничить фото своим лимитом, а видео — своим, большим
    """
    storage = LocalFileStorage(tmp_path)
    rules = media_rules(max_photo_bytes=len(PNG), max_video_bytes=len(MP4) * 3)
    video = await storage.save("v", chunks(MP4[:5], MP4[5:], MP4), rules)
    assert video.content_type == VideoType.MP4 and video.size == len(MP4) * 2
    with pytest.raises(FileTooLargeError, match=str(len(PNG))):
        await storage.save("p", chunks(PNG, b"\x00"), rules)
    with pytest.raises(FileTooLargeError):
        await storage.save("w", chunks(MP4, MP4, MP4, b"\x00"), rules)
    assert files_in(tmp_path) == {"v"}


@pytest.mark.anyio
async def test_storage_saves_split_image_and_rejects_bad_files(tmp_path):
    """
    Сохранить изображение из мелких частей и не оставить файлов после отказа
    """
    storage = LocalFileStorage(tmp_path)
    stored = await storage.save_image("a", chunks(PNG[:3], PNG[3:]), 1024)
    assert stored.content_type == ImageType.PNG and stored.size == len(PNG)
    assert storage.path("a").read_bytes() == PNG

    with pytest.raises(UnsupportedImageError):
        await storage.save_image("b", chunks(b"%PDF-1.7 not an image"), 1024)
    with pytest.raises(FileTooLargeError):
        await storage.save_image("c", chunks(PNG, PNG), len(PNG) + 1)
    with pytest.raises(UnsupportedImageError):
        await storage.save_image("d", chunks(b"\xff\xd8"), 1024)
    assert sorted(path.name for path in tmp_path.iterdir()) == ["a"]

    with pytest.raises(ValueError, match="ключ"):
        storage.path("../escape")
    await storage.delete(["a", "missing"])
    assert not any(tmp_path.iterdir())


def test_history_query_defaults_and_range():
    """
    Сортировать историю по дате от новых записей и проверять диапазон
    """
    query = EntryListQuery()
    assert query.sort().descending
    assert query.sort().field.attribute == "entry_date"
    with pytest.raises(ValidationError):
        EntryListQuery(date_from="2026-02-01", date_to="2026-01-01")


@pytest.mark.parametrize(
    ("on", "expected"),
    [
        (date(2027, 2, 28), [MonthDay(2, 28), MonthDay(2, 29)]),
        (date(2028, 2, 28), [MonthDay(2, 28)]),
        (date(2028, 2, 29), [MonthDay(2, 29)]),
        (date(2026, 12, 15), [MonthDay(12, 15)]),
    ],
)
def test_anniversary_days_cover_leap_day(on, expected):
    """
    В невисокосный год вспоминать 29 февраля вместе с 28-м
    """
    assert anniversary_days(on) == expected


def test_calendar_days_group_entries_and_pick_cover():
    """
    Сгруппировать записи по дням, посчитать фото и видео и взять обложкой первое фото
    """
    photo = SimpleNamespace(id_=uuid4(), content_type="image/png")
    video = SimpleNamespace(id_=uuid4(), content_type="video/mp4")
    day = date(2026, 3, 8)
    entries = [
        SimpleNamespace(entry_date=day, photos=[]),
        SimpleNamespace(entry_date=day, photos=[video, photo, video]),
        SimpleNamespace(entry_date=date(2026, 3, 1), photos=[]),
        SimpleNamespace(entry_date=date(2026, 3, 2), photos=[video]),
    ]
    days = calendar_days(entries)
    assert [(item.entry_date, item.entries, item.photos, item.videos) for item in days] == [
        (date(2026, 3, 1), 1, 0, 0),
        (date(2026, 3, 2), 1, 0, 1),
        (day, 2, 1, 2),
    ]
    assert days[0].cover_url is None and days[1].cover_url is None
    assert days[2].cover_url == f"/diary/photos/{photo.id_}/content"


def test_photo_tags_are_normalized():
    """
    Привести теги к нижнему регистру, убрать пробелы и повторы, ограничить число
    """
    assert UpdatePhoto(tags=[" Море ", "море", "Кот"]).tags == ["море", "кот"]
    with pytest.raises(ValidationError):
        UpdatePhoto(tags=[" "])
    with pytest.raises(ValidationError):
        UpdatePhoto(tags=[f"t{index}" for index in range(MAX_TAGS_PER_PHOTO + 1)])


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Diary в тестовой базе
    """
    migrate_service("diary", "diary")


@pytest.fixture
async def client(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить приложение Diary с реальной базой и временным каталогом файлов
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    monkeypatch.setenv("MAX_PHOTO_BYTES", "1024")
    monkeypatch.setenv("MAX_VIDEO_BYTES", "4096")
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


def files_in(directory) -> set[str]:
    """
    Вернуть имена файлов хранилища
    """
    return {path.name for path in directory.iterdir()}


@pytest.mark.anyio
async def test_diary_entry_with_photos(client, tmp_path):
    """
    Создать запись, прикрепить фотографии, изменить порядок и удалить всё вместе с файлами
    """
    created = await client.post(
        "/diary/entries", json={"entry_date": "2026-12-09", "text": "Первый снег"}
    )
    assert created.status_code == 201
    entry_id = created.json()["id"]
    photos_url = f"/diary/entries/{entry_id}/photos"

    first = await client.post(photos_url, files={"file": ("a.png", PNG)}, data={"caption": "Сад"})
    second = await client.post(photos_url, files={"file": ("b.jpg", JPEG, "image/png")})
    assert first.status_code == second.status_code == 201
    first_id, second_id = first.json()["id"], second.json()["id"]
    assert files_in(tmp_path) == {first_id, second_id}

    entry = (await client.get(f"/diary/entries/{entry_id}")).json()
    assert [photo["id_"] for photo in entry["photos"]] == [first_id, second_id]
    assert entry["photos"][0]["caption"] == "Сад"
    assert entry["photos"][1]["content_type"] == "image/jpeg"

    content = await client.get(entry["photos"][0]["content_url"])
    assert content.status_code == 200
    assert content.headers["content-type"] == "image/png" and content.content == PNG

    assert (
        await client.patch(f"/diary/photos/{first_id}", json={"position": 5})
    ).status_code == 200
    entry = (await client.get(f"/diary/entries/{entry_id}")).json()
    assert [photo["id_"] for photo in entry["photos"]] == [second_id, first_id]

    assert (await client.delete(f"/diary/photos/{second_id}")).status_code == 200
    assert (await client.delete(f"/diary/photos/{second_id}")).status_code == 404
    assert files_in(tmp_path) == {first_id}

    deleted = await client.post("/diary/entries/bulk-delete", json=[entry_id])
    assert deleted.json() == {"deleted": 1}
    assert files_in(tmp_path) == set()
    assert (await client.get(f"/diary/photos/{first_id}/content")).status_code == 404


@pytest.mark.anyio
async def test_storage_hashes_while_saving(tmp_path):
    """
    Посчитать SHA-256 по ходу записи и так же по готовому файлу
    """
    storage = LocalFileStorage(tmp_path)
    body = PNG + b"hash"
    stored = await storage.save("one", chunks(body[:5], body[5:]), media_rules(1024, 4096))
    assert stored.sha256 == hashlib.sha256(body).hexdigest()
    assert await storage.sha256("one") == stored.sha256


@pytest.mark.anyio
async def test_diary_skips_same_file_in_one_day(client, tmp_path):
    """
    Не сохранять второй раз файл, уже загруженный в любую запись этого дня
    """
    morning, evening, next_day = [
        (await client.post("/diary/entries", json={"entry_date": day})).json()["id"]
        for day in ("2033-03-01", "2033-03-01", "2033-03-02")
    ]
    photo = PNG + b"same-day"
    try:
        first = await client.post(
            f"/diary/entries/{morning}/photos", files={"file": ("a.png", photo)}
        )
        assert first.status_code == 201 and first.json()["duplicate"] is False
        first_id = first.json()["id"]

        again = await client.post(
            f"/diary/entries/{evening}/photos", files={"file": ("copy.png", photo)}
        )
        assert again.status_code == 200
        assert again.json() == {"id": first_id, "duplicate": True}
        assert files_in(tmp_path) == {first_id}
        assert (await client.get(f"/diary/entries/{evening}")).json()["photos"] == []

        other_day = await client.post(
            f"/diary/entries/{next_day}/photos", files={"file": ("a.png", photo)}
        )
        other_file = await client.post(
            f"/diary/entries/{evening}/photos", files={"file": ("b.png", PNG + b"other")}
        )
        assert other_day.status_code == other_file.status_code == 201
        assert len(files_in(tmp_path)) == 3
    finally:
        await client.post("/diary/entries/bulk-delete", json=[morning, evening, next_day])
    assert files_in(tmp_path) == set()


@pytest.mark.anyio
async def test_diary_concurrent_same_file_saved_once(client, tmp_path):
    """
    Одновременная загрузка одного файла в две записи дня сохраняет его один раз
    """
    first, second = [
        (await client.post("/diary/entries", json={"entry_date": "2033-04-01"})).json()["id"]
        for _ in range(2)
    ]
    photo = PNG + b"race"
    try:
        responses = await asyncio.gather(
            *(
                client.post(f"/diary/entries/{entry}/photos", files={"file": ("a.png", photo)})
                for entry in (first, second)
            )
        )
        assert sorted(response.status_code for response in responses) == [200, 201]
        assert len({response.json()["id"] for response in responses}) == 1
        assert len(files_in(tmp_path)) == 1
    finally:
        await client.post("/diary/entries/bulk-delete", json=[first, second])


@pytest.mark.anyio
async def test_diary_fills_hashes_of_old_photos(client, tmp_path):
    """
    Досчитать хеш фото, загруженного до проверки дублей, и затем отсечь его повтор
    """
    entry_id = (await client.post("/diary/entries", json={"entry_date": "2033-05-01"})).json()["id"]
    photo = PNG + b"old"
    url = f"/diary/entries/{entry_id}/photos"
    engine = DatabaseEngine(database_url())
    try:
        photo_id = (await client.post(url, files={"file": ("a.png", photo)})).json()["id"]
        missing = (await client.post(url, files={"file": ("b.png", PNG + b"lost")})).json()["id"]
        (tmp_path / missing).unlink()
        async with engine.transaction() as session:
            await session.execute(
                text("UPDATE diary.photos SET sha256 = NULL WHERE entry_id = :entry"),
                {"entry": entry_id},
            )
        # Без хеша старое фото не узнаётся, поэтому сначала досчитываем
        assert await app.state.diary_service.fill_missing_sha256() >= 1
        again = await client.post(url, files={"file": ("copy.png", photo)})
        assert again.json() == {"id": photo_id, "duplicate": True}
    finally:
        await engine.dispose()
        await client.post("/diary/entries/bulk-delete", json=[entry_id])


@pytest.mark.anyio
async def test_diary_rejects_uploads_without_leftovers(client, tmp_path):
    """
    Отклонить загрузку в отсутствующую запись, не изображение и слишком большой файл
    """
    missing = await client.post(f"/diary/entries/{uuid4()}/photos", files={"file": ("a", PNG)})
    assert missing.status_code == 404

    entry_id = (await client.post("/diary/entries", json={"entry_date": "2026-01-01"})).json()["id"]
    try:
        url = f"/diary/entries/{entry_id}/photos"
        not_image = await client.post(url, files={"file": ("a.txt", b"hello world, not image")})
        assert not_image.status_code == 415
        too_large = await client.post(url, files={"file": ("a.png", PNG * 40)})
        assert too_large.status_code == 413
        assert files_in(tmp_path) == set()
    finally:
        await client.post("/diary/entries/bulk-delete", json=[entry_id])


@pytest.mark.anyio
async def test_diary_video_upload_limits_and_ranges(client, tmp_path):
    """
    Принять видео больше лимита фото, отдать его частями для перемотки и учесть в календаре
    """
    entry_id = (await client.post("/diary/entries", json={"entry_date": "2032-05-09"})).json()["id"]
    try:
        url = f"/diary/entries/{entry_id}/photos"
        video_bytes = MP4 + bytes(range(256)) * 8
        assert 1024 < len(video_bytes) <= 4096
        uploaded = await client.post(url, files={"file": ("clip.mp4", video_bytes, "video/mp4")})
        assert uploaded.status_code == 201
        too_large = await client.post(url, files={"file": ("big.mov", MOV * 100)})
        assert too_large.status_code == 413
        heic = await client.post(url, files={"file": ("IMG.HEIC", HEIC)})
        assert heic.status_code == 415 and "MP4, MOV, WebM" in heic.json()["detail"]

        entry = (await client.get(f"/diary/entries/{entry_id}")).json()
        [video] = entry["photos"]
        assert (video["kind"], video["content_type"]) == ("video", "video/mp4")

        part = await client.get(video["content_url"], headers={"range": "bytes=10-19"})
        assert part.status_code == 206 and part.content == video_bytes[10:20]
        assert part.headers["content-range"] == f"bytes 10-19/{len(video_bytes)}"
        assert part.headers["accept-ranges"] == "bytes"

        assert (await client.post(url, files={"file": ("a.png", PNG)})).status_code == 201
        [day] = (await client.get("/diary/calendar", params={"year": 2032, "month": 5})).json()
        photo = (await client.get(f"/diary/entries/{entry_id}")).json()["photos"][1]
        assert (day["photos"], day["videos"]) == (1, 1)
        assert day["cover_url"] == photo["content_url"] and photo["kind"] == "photo"
    finally:
        await client.post("/diary/entries/bulk-delete", json=[entry_id])
    assert files_in(tmp_path) == set()


@pytest.mark.anyio
async def test_diary_history_by_dates(client):
    """
    Вернуть записи диапазона по убыванию даты и пройти страницы курсором
    """
    ids = []
    try:
        for day in ("2031-01-02", "2031-01-01", "2031-01-03", "2030-12-31"):
            response = await client.post("/diary/entries", json={"entry_date": day})
            ids.append(response.json()["id"])
        params = {"date_from": "2031-01-01", "date_to": "2031-01-03", "limit": 2}
        first = (await client.get("/diary/entries", params=params)).json()
        assert [item["entry_date"] for item in first["items"]] == ["2031-01-03", "2031-01-02"]
        second = (
            await client.get("/diary/entries", params={**params, "cursor": first["next_cursor"]})
        ).json()
        assert [item["entry_date"] for item in second["items"]] == ["2031-01-01"]
        assert second["next_cursor"] is None
        ascending = await client.get("/diary/entries", params={**params, "direction": "asc"})
        assert ascending.json()["items"][0]["entry_date"] == "2031-01-01"
        mismatch = await client.get(
            "/diary/entries", params={**params, "direction": "asc", "cursor": first["next_cursor"]}
        )
        assert mismatch.status_code == 400
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)


async def create_entries(client, *days: str) -> list[str]:
    """
    Создать записи за указанные даты и вернуть их UUID
    """
    return [
        (await client.post("/diary/entries", json={"entry_date": day})).json()["id"] for day in days
    ]


@pytest.mark.anyio
async def test_diary_calendar_month(client):
    """
    Показать в календаре только дни месяца с записями, числом фото и обложкой
    """
    ids = await create_entries(client, "2041-02-03", "2041-02-03", "2041-02-28", "2041-03-01")
    try:
        photo = await client.post(f"/diary/entries/{ids[1]}/photos", files={"file": ("a", PNG)})
        response = await client.get("/diary/calendar", params={"year": 2041, "month": 2})
        assert response.status_code == 200
        assert response.json() == [
            {
                "entry_date": "2041-02-03",
                "entries": 2,
                "photos": 1,
                "videos": 0,
                "cover_url": f"/diary/photos/{photo.json()['id']}/content",
            },
            {
                "entry_date": "2041-02-28",
                "entries": 1,
                "photos": 0,
                "videos": 0,
                "cover_url": None,
            },
        ]
        invalid = await client.get("/diary/calendar", params={"year": 2041, "month": 13})
        assert invalid.status_code == 422
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_diary_on_this_day_returns_previous_years(client):
    """
    Вернуть записи прошлых лет за тот же день, включая 29 февраля для 28-го
    """
    ids = await create_entries(
        client, "2040-02-29", "2042-02-28", "2043-02-28", "2041-02-28", "2043-03-01"
    )
    try:
        response = await client.get("/diary/memories/on-this-day", params={"on": "2043-02-28"})
        assert response.status_code == 200
        assert [item["entry_date"] for item in response.json()] == [
            "2042-02-28",
            "2041-02-28",
            "2040-02-29",
        ]
        leap = await client.get("/diary/memories/on-this-day", params={"on": "2044-02-28"})
        assert [item["entry_date"] for item in leap.json()] == [
            "2043-02-28",
            "2042-02-28",
            "2041-02-28",
        ]
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_diary_random_memories(client):
    """
    Вернуть случайные записи не больше запрошенного числа
    """
    ids = await create_entries(client, "2045-05-01", "2045-05-02", "2045-05-03")
    try:
        one = await client.get("/diary/memories/random", params={"limit": 1})
        assert one.status_code == 200 and len(one.json()) == 1
        many = await client.get("/diary/memories/random", params={"limit": 20})
        assert set(ids) <= {item["id_"] for item in many.json()}
        assert (await client.get("/diary/memories/random", params={"limit": 0})).status_code == 422
        assert (await client.get("/diary/memories/random", params={"limit": 21})).status_code == 422
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_diary_photo_tags_search(client):
    """
    Сохранить теги при загрузке и изменении фото, найти фото по тегу и посчитать теги
    """
    sea, cat = f"море-{uuid4().hex[:8]}", f"кот-{uuid4().hex[:8]}"
    ids = await create_entries(client, "2046-07-01", "2046-08-01")
    try:
        old = await client.post(
            f"/diary/entries/{ids[0]}/photos",
            files={"file": ("a.png", PNG)},
            data={"tags": [sea.upper(), cat]},
        )
        new = await client.post(f"/diary/entries/{ids[1]}/photos", files={"file": ("b", JPEG)})
        old_id, new_id = old.json()["id"], new.json()["id"]
        entry = (await client.get(f"/diary/entries/{ids[0]}")).json()
        assert entry["photos"][0]["tags"] == [sea, cat]

        patched = await client.patch(f"/diary/photos/{new_id}", json={"tags": [f" {sea} "]})
        assert patched.status_code == 200
        found = (await client.get("/diary/photos", params={"tag": sea.upper()})).json()
        assert [(item["id_"], item["entry_date"]) for item in found] == [
            (new_id, "2046-08-01"),
            (old_id, "2046-07-01"),
        ]
        assert found[1]["entry_id"] == ids[0]
        assert found[1]["content_url"] == f"/diary/photos/{old_id}/content"
        limited = await client.get("/diary/photos", params={"tag": sea, "limit": 1})
        assert [item["id_"] for item in limited.json()] == [new_id]

        usage = {item["name"]: item["count"] for item in (await client.get("/diary/tags")).json()}
        assert usage[sea] == 2 and usage[cat] == 1

        caption_only = await client.patch(f"/diary/photos/{old_id}", json={"caption": "Пляж"})
        assert caption_only.status_code == 200
        entry = (await client.get(f"/diary/entries/{ids[0]}")).json()
        assert entry["photos"][0]["tags"] == [sea, cat]
        assert (await client.get("/diary/photos", params={"tag": " "})).status_code == 422
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)
