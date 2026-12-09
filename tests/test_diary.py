"""
Проверки хранилища изображений и API дневника
"""

from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from services.common.files import (
    FileTooLargeError,
    ImageType,
    LocalFileStorage,
    UnsupportedImageError,
)
from services.diary.main import app
from services.diary.schema.entry import EntryListQuery
from tests.postgres import migrate_service

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32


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
