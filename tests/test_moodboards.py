"""
Проверки мудбордов: схемы, загрузка картинок, папки, порядок и связь с трекером
"""

import asyncio
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from services.common.db.config import database_url
from services.moodboards.main import app
from services.moodboards.schema.board import CreateBoard, UpdateBoard
from services.moodboards.schema.folder import CreateFolder
from tests.postgres import migrate_service

BOARDS = "/moodboards/boards"
FOLDERS = "/moodboards/folders"
PNG = b"\x89PNG\r\n\x1a\n"
MAX_BYTES = 1024


def picture(name: str) -> bytes:
    """
    Картинка PNG, содержимое которой зависит от названия
    """
    return PNG + name.encode() + b"\x00" * 16


@pytest.mark.parametrize("payload", [{}, {"title": "  "}, {"title": "x", "folder_id": "тема"}])
def test_create_rejects_invalid_values(payload):
    """
    Отклонить мудборд без названия и с неверной папкой
    """
    with pytest.raises(ValidationError):
        CreateBoard(**payload)


def test_titles_are_trimmed_and_required():
    """
    Обрезать пробелы в названиях; название нельзя стереть, а папку и связь можно
    """
    assert CreateBoard(title=" Обломов ").title == "Обломов"
    assert CreateFolder(title=" Литература ").title == "Литература"
    with pytest.raises(ValidationError):
        UpdateBoard(title=None)
    changed = UpdateBoard(folder_id=None, tracker_item_id=None)
    assert changed.model_dump(exclude_unset=True) == {"folder_id": None, "tracker_item_id": None}


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Moodboards в тестовой базе
    """
    migrate_service("moodboards", "moodboards")


@pytest.fixture
def empty_moodboards(migrated_postgres):
    """
    Очистить мудборды: порядок и счётчики считаются по всей таблице
    """
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE moodboards.boards, moodboards.folders"))
    finally:
        engine.dispose()


@pytest.fixture
def files_dir(tmp_path, monkeypatch):
    """
    Отдельный каталог картинок и маленький предел размера файла
    """
    folder = tmp_path / "moodboards"
    monkeypatch.setenv("FILES_DIR", str(folder))
    monkeypatch.setenv("MAX_IMAGE_BYTES", str(MAX_BYTES))
    return folder


@pytest.fixture
async def client(empty_moodboards, files_dir):
    """
    Запустить приложение Moodboards с реальной базой
    """
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


async def upload(
    client: httpx.AsyncClient, title: str, content: bytes | None = None, **fields: str
) -> httpx.Response:
    """
    Отправить картинку с полями мудборда
    """
    return await client.post(
        BOARDS,
        files={"file": ("board.png", picture(title) if content is None else content)},
        data={"title": title, **fields},
    )


async def add_board(client: httpx.AsyncClient, title: str, **fields: str) -> str:
    """
    Добавить мудборд и вернуть его UUID
    """
    response = await upload(client, title, **fields)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def add_folder(client: httpx.AsyncClient, title: str) -> str:
    """
    Создать папку и вернуть её UUID
    """
    response = await client.post(FOLDERS, json={"title": title})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def read(client: httpx.AsyncClient, board_id: str) -> dict:
    """
    Прочитать мудборд
    """
    response = await client.get(f"{BOARDS}/{board_id}")
    assert response.status_code == 200, response.text
    return response.json()


async def titles(client: httpx.AsyncClient, **params) -> list[str]:
    """
    Названия мудбордов первой страницы в порядке папки
    """
    response = await client.get(BOARDS, params={"sort_by": "position", **params})
    assert response.status_code == 200, response.text
    return [item["title"] for item in response.json()["items"]]


async def folder_list(client: httpx.AsyncClient) -> dict:
    """
    Прочитать папки со счётчиками
    """
    response = await client.get(FOLDERS)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.anyio
async def test_board_keeps_fields_and_file(client, files_dir):
    """
    Сохранить поля вместе с картинкой, отдать файл, изменить и удалить вместе с файлом
    """
    folder_id, item_id = await add_folder(client, "Литература"), str(uuid4())
    board_id = await add_board(
        client,
        "Обломов",
        folder_id=folder_id,
        tracker_item_id=item_id,
        made_on="2026-12-24",
        notes="Халат и берёзы",
    )
    board = await read(client, board_id)
    assert board["title"] == "Обломов" and board["notes"] == "Халат и берёзы"
    assert board["folder_id"] == folder_id and board["tracker_item_id"] == item_id
    assert board["made_on"] == "2026-12-24" and board["content_type"] == "image/png"

    content = await client.get(f"{BOARDS}/{board_id}/content")
    assert content.content == picture("Обломов")
    assert content.headers["content-type"] == "image/png"

    changes = {"title": "Илья Ильич", "tracker_item_id": None}
    assert (await client.patch(f"{BOARDS}/{board_id}", json=changes)).status_code == 200
    board = await read(client, board_id)
    assert board["title"] == "Илья Ильич" and board["tracker_item_id"] is None
    assert board["notes"] == "Халат и берёзы" and board["folder_id"] == folder_id

    deleted = await client.post(f"{BOARDS}/bulk-delete", json=[board_id, str(uuid4())])
    assert deleted.json() == {"deleted": 1}
    assert list(files_dir.iterdir()) == []
    for path in ("", "/content"):
        assert (await client.get(f"{BOARDS}/{board_id}{path}")).status_code == 404
    assert (await client.patch(f"{BOARDS}/{board_id}", json={"title": "x"})).status_code == 404


@pytest.mark.anyio
async def test_same_picture_is_not_stored_twice(client, files_dir):
    """
    Повтор переноса возвращает имеющийся мудборд и не меняет его
    """
    board_id = await add_board(client, "Долохов")
    folder_id = await add_folder(client, "Война и мир")
    again = await upload(client, "Другое", picture("Долохов"), folder_id=folder_id)
    assert again.status_code == 200
    assert again.json() == {"id": board_id, "duplicate": True}
    assert (await read(client, board_id))["title"] == "Долохов"
    assert [path.name for path in files_dir.iterdir()] == [board_id]


@pytest.mark.anyio
async def test_concurrent_uploads_keep_one_copy_and_distinct_places(client, files_dir):
    """
    Одновременные загрузки не задваивают картинку и не занимают одно место
    """
    copies = await asyncio.gather(*(upload(client, "Бакалавр") for _ in range(4)))
    assert sorted(response.status_code for response in copies) == [200, 200, 200, 201]
    assert len({response.json()["id"] for response in copies}) == 1

    ids = await asyncio.gather(*(add_board(client, f"Доска {n}") for n in range(4)))
    places = [(await read(client, board_id))["position"] for board_id in ids]
    assert sorted(places) == [1, 2, 3, 4]
    assert len(list(files_dir.iterdir())) == 5


@pytest.mark.anyio
async def test_upload_rejects_bad_files_and_missing_folder(client, files_dir):
    """
    Не принять не картинку, слишком большой файл и чужую папку; файл не оставлять
    """
    assert (await upload(client, "x", b"just a text file")).status_code == 415
    assert (await upload(client, "x", PNG + b"\x00" * MAX_BYTES)).status_code == 413
    assert (await upload(client, "x", folder_id=str(uuid4()))).status_code == 404
    assert (await upload(client, "  ")).status_code == 422
    assert list(files_dir.iterdir()) == []


@pytest.mark.anyio
async def test_boards_are_reordered_and_moved_between_folders(client):
    """
    Переставить мудборд внутри папки, перенести в конец другой папки и на выбранное место
    """
    first, second = await add_folder(client, "Достоевский"), await add_folder(client, "Мор")
    ids = {
        title: await add_board(client, title, folder_id=first)
        for title in ("Ставрогин", "Иван", "Катерина")
    }
    await add_board(client, "Гаруспик", folder_id=second)

    await client.patch(f"{BOARDS}/{ids['Катерина']}", json={"position": 0})
    assert await titles(client, folder_id=first) == ["Катерина", "Ставрогин", "Иван"]

    await client.patch(f"{BOARDS}/{ids['Ставрогин']}", json={"folder_id": second})
    assert await titles(client, folder_id=second) == ["Гаруспик", "Ставрогин"]

    await client.patch(f"{BOARDS}/{ids['Иван']}", json={"folder_id": second, "position": 1})
    assert await titles(client, folder_id=second) == ["Гаруспик", "Иван", "Ставрогин"]

    await client.patch(f"{BOARDS}/{ids['Иван']}", json={"folder_id": None})
    assert await titles(client, unfiled=True) == ["Иван"]
    assert await titles(client, folder_id=first) == ["Катерина"]

    missing = await client.patch(f"{BOARDS}/{ids['Иван']}", json={"folder_id": str(uuid4())})
    assert missing.status_code == 404


@pytest.mark.anyio
async def test_folders_have_order_counts_and_cover(client):
    """
    Папки идут по порядку, знают число мудбордов, а обложка — первый мудборд
    """
    books, games = await add_folder(client, "Книги"), await add_folder(client, "Игры")
    await add_board(client, "Обломов", folder_id=books)
    cover = await add_board(client, "Курагины", folder_id=books)
    await add_board(client, "Просто так")
    await client.patch(f"{BOARDS}/{cover}", json={"position": 0})

    found = await folder_list(client)
    assert found["total"] == 3 and found["unfiled"] == 1
    assert [(f["title"], f["boards"], f["cover_board_id"]) for f in found["folders"]] == [
        ("Книги", 2, cover),
        ("Игры", 0, None),
    ]

    changes = {"position": 0, "title": "Видеоигры"}
    assert (await client.patch(f"{FOLDERS}/{games}", json=changes)).status_code == 200
    found = await folder_list(client)
    assert [folder["title"] for folder in found["folders"]] == ["Видеоигры", "Книги"]
    assert (await client.patch(f"{FOLDERS}/{uuid4()}", json=changes)).status_code == 404


@pytest.mark.anyio
async def test_folder_keeps_tracker_link(client):
    """
    Связь папки с трекером задаётся при создании и правке, null её снимает, пропуск не меняет
    """
    first, second = str(uuid4()), str(uuid4())
    created = await client.post(FOLDERS, json={"title": "Бесы", "tracker_item_id": first})
    folder = f"{FOLDERS}/{created.json()['id']}"

    async def link() -> str | None:
        """
        Текущая связь папки
        """
        return (await folder_list(client))["folders"][0]["tracker_item_id"]

    assert await link() == first
    for changes, expected in [
        ({"title": "Достоевский"}, first),
        ({"tracker_item_id": second}, second),
        ({"tracker_item_id": None}, None),
    ]:
        assert (await client.patch(folder, json=changes)).status_code == 200
        assert await link() == expected


@pytest.mark.anyio
async def test_deleted_folder_leaves_boards_unfiled(client):
    """
    Удаление папки не трогает мудборды: они встают в конец списка «Без папки» по порядку
    """
    folder_id = await add_folder(client, "Временная")
    await add_board(client, "Раньше всех")
    await add_board(client, "Первый", folder_id=folder_id)
    await add_board(client, "Второй", folder_id=folder_id)

    assert (await client.delete(f"{FOLDERS}/{folder_id}")).status_code == 200
    assert await titles(client, unfiled=True) == ["Раньше всех", "Первый", "Второй"]
    assert (await folder_list(client))["folders"] == []
    assert (await client.delete(f"{FOLDERS}/{folder_id}")).status_code == 404


@pytest.mark.anyio
async def test_list_filters_and_pages(client):
    """
    Отобрать мудборды по позиции трекера и тексту, пройти порядок папки страницами
    """
    item_id = str(uuid4())
    await add_board(client, "Обломов", tracker_item_id=item_id)
    await add_board(client, "Долохов", notes="Дуэль и перчатки")
    await add_board(client, "Курагины")

    assert await titles(client, tracker_item_id=item_id) == ["Обломов"]
    assert await titles(client, search="дуэль") == ["Долохов"]

    seen, cursor = [], None
    while True:
        params = {"sort_by": "position", "limit": 2, **({"cursor": cursor} if cursor else {})}
        page = (await client.get(BOARDS, params=params)).json()
        seen += [item["title"] for item in page["items"]]
        if (cursor := page["next_cursor"]) is None:
            break
    assert seen == ["Обломов", "Долохов", "Курагины"]
