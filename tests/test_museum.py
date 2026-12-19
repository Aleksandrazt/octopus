"""
Проверки личного музея: правила века и работы дня, схемы, работы с изображениями,
обзор коллекции, работа дня и залы-подборки
"""

import asyncio
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from services.common.db.config import database_url
from services.museum.daily import daily_offset
from services.museum.era import century_of, roman_to_int
from services.museum.main import app
from services.museum.schema.work import CreateWork, UpdateWork
from tests.postgres import migrate_service

WORKS = "/museum/works"
HALLS = "/museum/halls"
IMAGES = "/museum/images"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
DAY = date(2026, 12, 18)


@pytest.mark.parametrize(
    ("era", "century"),
    [
        ("1889", 19),
        ("1900", 19),
        ("1901", 20),
        ("ок. 1503", 16),
        ("1650-е", 17),
        ("1503–1519", 16),
        ("XVII век", 17),
        ("конец XIX в.", 19),
        ("IV", 4),
        ("17 век", 17),
        ("V век до н. э.", -5),
        ("500 до н.э.", -5),
        ("ХIХ век", 19),
        ("Х век", 10),
        ("3500", None),
        ("LXXX", None),
        ("XL век до н. э.", -40),
        ("Эпоха Возрождения", None),
        ("середина хх века", 20),
        ("Ренессанс", None),
        ("", None),
        (None, None),
    ],
)
def test_century_of_era(era, century):
    """
    Вычислить век из года, римского или арабского века; до нашей эры — отрицательный
    """
    assert century_of(era) == century


def test_roman_numerals_subtract():
    """
    Римская запись учитывает вычитание меньшей цифры перед большей
    """
    assert [roman_to_int(n) for n in ("I", "IV", "IX", "XIV", "XIX", "XXI")] == [
        1,
        4,
        9,
        14,
        19,
        21,
    ]


def test_daily_offset_cycles_through_all_works():
    """
    Работа дня не меняется в течение дня и не повторяется, пока не покажутся все
    """
    offsets = [daily_offset(DAY + timedelta(days=shift), 5) for shift in range(5)]
    assert sorted(offsets) == [0, 1, 2, 3, 4]
    assert daily_offset(DAY, 5) == daily_offset(DAY, 5)
    with pytest.raises(ValueError):
        daily_offset(DAY, 0)


def test_create_normalizes_title_and_tags():
    """
    Обрезать пробелы и привести теги к одному виду, как в заметках
    """
    record = CreateWork(title=" Звёздная ночь ", tags=["#Пейзаж", "пейзаж", " Ночь "])
    assert record.title == "Звёздная ночь"
    assert record.tags == ["пейзаж", "ночь"]


@pytest.mark.parametrize(
    "payload",
    [{}, {"title": "  "}, {"title": "x", "tags": ["#"]}, {"title": "x", "kind": "poem"}],
)
def test_create_rejects_invalid_values(payload):
    """
    Отклонить работу без названия, пустой тег и неизвестный вид
    """
    with pytest.raises(ValidationError):
        CreateWork(**payload)


def test_patch_rejects_null_title():
    """
    Название обязательно: в изменении его нельзя стереть, а автора можно
    """
    with pytest.raises(ValidationError):
        UpdateWork(title=None)
    assert UpdateWork(author=None).model_fields_set == {"author"}


def test_seen_on_rejects_future_date():
    """
    Дату встречи с работой в будущем не принимать ни при добавлении, ни при изменении
    """
    today = datetime.now(UTC).date()
    assert CreateWork(title="x", seen_on=today).seen_on == today
    assert UpdateWork(seen_on=today - timedelta(days=365)).seen_on is not None
    far = today + timedelta(days=30)
    for model in (CreateWork, UpdateWork):
        with pytest.raises(ValidationError, match="не может быть в будущем"):
            model(title="x", seen_on=far)


def test_api_rejects_future_seen_on(monkeypatch):
    """
    API отвечает 422 с понятной причиной на дату встречи в будущем, не трогая базу
    """
    future = (datetime.now(UTC).date() + timedelta(days=30)).isoformat()

    async def post() -> httpx.Response:
        """
        Отправить работу с датой встречи в будущем
        """
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.post(WORKS, json={"title": "x", "seen_on": future})

    monkeypatch.setattr(app.state, "work_service", object(), raising=False)
    response = asyncio.run(post())
    assert response.status_code == 422
    assert "не может быть в будущем" in response.text


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Museum в тестовой базе
    """
    migrate_service("museum", "museum")


@pytest.fixture
def empty_museum(migrated_postgres):
    """
    Очистить музей: работа дня, случайная работа и обзор смотрят на всю коллекцию
    """
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            connection.execute(
                text("TRUNCATE museum.hall_works, museum.halls, museum.work_images, museum.works")
            )
    finally:
        engine.dispose()


@pytest.fixture
def files_dir(tmp_path, monkeypatch):
    """
    Отдельный каталог изображений и маленький предел размера файла
    """
    folder = tmp_path / "museum"
    monkeypatch.setenv("FILES_DIR", str(folder))
    monkeypatch.setenv("MAX_IMAGE_BYTES", "1024")
    return folder


@pytest.fixture
async def client(empty_museum, files_dir):
    """
    Запустить приложение Museum с реальной базой
    """
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


async def create_work(client: httpx.AsyncClient, **payload) -> str:
    """
    Добавить работу и вернуть её UUID
    """
    response = await client.post(WORKS, json=payload)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def upload(
    client: httpx.AsyncClient, work_id: str, content: bytes = PNG, caption: str | None = None
) -> httpx.Response:
    """
    Загрузить изображение работы
    """
    data = {"caption": caption} if caption else None
    return await client.post(
        f"{WORKS}/{work_id}/images", files={"file": ("work.png", content)}, data=data
    )


async def add_image(client: httpx.AsyncClient, work_id: str, content: bytes = PNG) -> str:
    """
    Загрузить изображение и вернуть его UUID
    """
    response = await upload(client, work_id, content)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def read_work(client: httpx.AsyncClient, work_id: str) -> dict:
    """
    Прочитать работу
    """
    response = await client.get(f"{WORKS}/{work_id}")
    assert response.status_code == 200, response.text
    return response.json()


async def titles(client: httpx.AsyncClient, **params) -> list[str]:
    """
    Названия работ первой страницы по алфавиту
    """
    response = await client.get(WORKS, params={"sort_by": "title", **params})
    assert response.status_code == 200, response.text
    return [item["title"] for item in response.json()["items"]]


async def create_hall(client: httpx.AsyncClient, title: str) -> str:
    """
    Создать зал и вернуть его UUID
    """
    response = await client.post(HALLS, json={"title": title})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def hang(client: httpx.AsyncClient, hall_id: str, work_id: str, **extra) -> httpx.Response:
    """
    Повесить работу в зал
    """
    return await client.post(f"{HALLS}/{hall_id}/works", json={"work_id": work_id, **extra})


@pytest.mark.anyio
async def test_work_keeps_fields_and_recomputes_century(client):
    """
    Сохранить поля работы, вычислить век и пересчитать его только при смене эпохи
    """
    work_id = await create_work(
        client,
        title="Звёздная ночь",
        author="Винсент Ван Гог",
        era="1889",
        seen_at="MoMA, Нью-Йорк",
        seen_on="2025-05-02",
        notes="Вихри неба",
        tags=["#ночь"],
    )
    work = await read_work(client, work_id)
    assert work["century"] == 19 and work["kind"] == "painting"
    assert work["tags"] == ["ночь"] and work["images"] == [] and work["hall_ids"] == []

    await client.patch(f"{WORKS}/{work_id}", json={"notes": "Ещё раз посмотреть"})
    assert (await read_work(client, work_id))["century"] == 19

    await client.patch(f"{WORKS}/{work_id}", json={"era": "XVII век", "author": None})
    work = await read_work(client, work_id)
    assert work["century"] == 17 and work["author"] is None

    await client.patch(f"{WORKS}/{work_id}", json={"era": None})
    assert (await read_work(client, work_id))["century"] is None

    missing = await client.patch(f"{WORKS}/{uuid4()}", json={"notes": "x"})
    assert missing.status_code == 404


@pytest.mark.anyio
async def test_images_keep_order_and_first_is_cover(client, files_dir):
    """
    Добавлять изображения в конец, отдавать файл, переставлять и удалять вместе с файлом
    """
    work_id = await create_work(client, title="Подсолнухи")
    first = await add_image(client, work_id, PNG)
    second = await add_image(client, work_id, JPEG)
    captioned = await upload(client, work_id, PNG, caption="Табличка")
    assert captioned.status_code == 201
    third = captioned.json()["id"]

    images = (await read_work(client, work_id))["images"]
    assert [image["id_"] for image in images] == [first, second, third]
    assert images[1]["content_type"] == "image/jpeg" and images[2]["caption"] == "Табличка"

    content = await client.get(f"{IMAGES}/{second}/content")
    assert content.status_code == 200 and content.content == JPEG
    assert content.headers["content-type"] == "image/jpeg"

    moved = await client.patch(f"{IMAGES}/{third}", json={"position": 0})
    assert moved.status_code == 200
    images = (await read_work(client, work_id))["images"]
    assert [image["id_"] for image in images] == [third, first, second]
    assert [image["position"] for image in images] == [0, 1, 2]

    assert (await client.delete(f"{IMAGES}/{first}")).status_code == 200
    assert not (files_dir / first).exists()
    assert (await client.delete(f"{IMAGES}/{first}")).status_code == 404
    assert (await client.get(f"{IMAGES}/{first}/content")).status_code == 404


@pytest.mark.anyio
async def test_image_upload_rejects_bad_files_and_missing_work(client, files_dir):
    """
    Не принять не изображение и слишком большой файл; для чужой работы файл не оставлять
    """
    work_id = await create_work(client, title="Чёрный квадрат")
    assert (await upload(client, work_id, b"not an image at all")).status_code == 415
    assert (await upload(client, work_id, PNG + b"\x00" * 2048)).status_code == 413
    assert (await upload(client, str(uuid4()))).status_code == 404
    assert list(files_dir.iterdir()) == []
    assert (await read_work(client, work_id))["images"] == []


@pytest.mark.anyio
async def test_delete_works_removes_files_and_exhibits(client, files_dir):
    """
    Удалить работы вместе с файлами; из залов они пропадают, сами залы остаются
    """
    work_id = await create_work(client, title="Купание красного коня")
    image_id = await add_image(client, work_id)
    hall_id = await create_hall(client, "Русский авангард")
    assert (await hang(client, hall_id, work_id)).status_code == 200

    response = await client.post(f"{WORKS}/bulk-delete", json=[work_id, str(uuid4())])
    assert response.json() == {"deleted": 1}
    assert not (files_dir / image_id).exists()
    hall = (await client.get(f"{HALLS}/{hall_id}")).json()
    assert hall["works"] == 0 and hall["exhibits"] == [] and hall["cover_image_id"] is None


@pytest.mark.anyio
async def test_list_filters_and_search(client):
    """
    Отбирать работы по виду, автору без учёта регистра, тегу, веку, месту, залу и тексту
    """
    await create_work(
        client, title="Звёздная ночь", author="Ван Гог", era="1889", tags=["ночь"], seen_at="MoMA"
    )
    await create_work(client, title="Ирисы", author="ван гог", era="1889", seen_at="moma")
    await create_work(
        client, title="Девочка с персиками", author="Серов", era="1887", notes="Абрамцево"
    )
    photo = await create_work(client, title="Обед на небоскрёбе", kind="photo", era="1932")
    hall_id = await create_hall(client, "Фото")
    await hang(client, hall_id, photo)

    assert await titles(client) == [
        "Девочка с персиками",
        "Звёздная ночь",
        "Ирисы",
        "Обед на небоскрёбе",
    ]
    assert await titles(client, author="ВАН ГОГ") == ["Звёздная ночь", "Ирисы"]
    assert await titles(client, kind="photo") == ["Обед на небоскрёбе"]
    assert await titles(client, tag="#Ночь") == ["Звёздная ночь"]
    assert await titles(client, century=20) == ["Обед на небоскрёбе"]
    assert await titles(client, seen_at="moma") == ["Звёздная ночь", "Ирисы"]
    assert await titles(client, hall_id=hall_id) == ["Обед на небоскрёбе"]
    assert await titles(client, search="абрамц") == ["Девочка с персиками"]

    first = await client.get(WORKS, params={"sort_by": "title", "limit": 2})
    cursor = first.json()["next_cursor"]
    rest = await titles(client, cursor=cursor)
    assert rest == ["Ирисы", "Обед на небоскрёбе"]


@pytest.mark.anyio
async def test_overview_groups_with_counts_and_covers(client):
    """
    Сгруппировать работы по авторам, видам, тегам, векам и местам; обложка — последняя
    добавленная работа группы с изображением
    """
    old = await create_work(client, title="Едоки картофеля", author="Ван Гог", era="1885")
    old_cover = await add_image(client, old)
    new = await create_work(
        client, title="Звёздная ночь", author="ван гог", era="1889", tags=["ночь"]
    )
    new_cover = await add_image(client, new)
    await add_image(client, new)
    await create_work(client, title="Без картинки", author="Ван Гог", kind="drawing")
    await create_work(client, title="Ночной снимок", kind="photo", era="1999", tags=["ночь"])

    overview = (await client.get("/museum/overview")).json()
    assert overview["total"] == 4
    ((author_key, author),) = [(a["key"].lower(), a) for a in overview["authors"]]
    assert author_key == "ван гог" and author["count"] == 3
    assert author["cover_image_id"] == new_cover != old_cover
    kinds = {group["key"]: group["count"] for group in overview["kinds"]}
    assert kinds == {"painting": 2, "drawing": 1, "photo": 1}
    assert overview["tags"] == [{"key": "ночь", "count": 2, "cover_image_id": new_cover}]
    centuries = {group["key"]: group["count"] for group in overview["centuries"]}
    assert centuries == {19: 2, 20: 1}
    assert overview["places"] == []


@pytest.mark.anyio
async def test_daily_and_random_pick_works_with_images(client):
    """
    Работа дня постоянна в течение дня и меняется назавтра; случайная — не повтор
    """
    empty = await client.get(f"{WORKS}/daily", params={"day": DAY.isoformat()})
    assert empty.json() == {"work": None}
    assert (await client.get(f"{WORKS}/random")).json() == {"work": None}

    await create_work(client, title="Без изображения")
    pictured = []
    for title in ("Первая", "Вторая", "Третья"):
        work_id = await create_work(client, title=title)
        await add_image(client, work_id)
        pictured.append(work_id)

    async def daily(day: date) -> str:
        response = await client.get(f"{WORKS}/daily", params={"day": day.isoformat()})
        assert response.status_code == 200, response.text
        return response.json()["work"]["id_"]

    today = await daily(DAY)
    assert today == await daily(DAY)
    week = {await daily(DAY + timedelta(days=shift)) for shift in range(3)}
    assert week == set(pictured)

    for _ in range(5):
        other = await client.get(f"{WORKS}/random", params={"exclude": today})
        assert other.json()["work"]["id_"] in set(pictured) - {today}


@pytest.mark.anyio
async def test_halls_order_hang_and_reorder(client):
    """
    Залы идут по порядку; работы вешаются в конец, повтор не дублирует, порядок и подпись
    меняются, зал без выбранной обложки берёт обложку первой работы
    """
    first_hall = await create_hall(client, "Импрессионисты")
    second_hall = await create_hall(client, "Ночь")
    moved = await client.patch(f"{HALLS}/{second_hall}", json={"position": 0})
    assert moved.status_code == 200
    listed = (await client.get(HALLS)).json()
    assert [hall["id_"] for hall in listed] == [second_hall, first_hall]

    monet = await create_work(client, title="Впечатление")
    monet_cover = await add_image(client, monet)
    renoir = await create_work(client, title="Бал в Мулен де ла Галетт")
    renoir_cover = await add_image(client, renoir)
    assert (await hang(client, first_hall, monet, caption="Отсюда название")).status_code == 200
    assert (await hang(client, first_hall, renoir)).status_code == 200
    assert (await hang(client, first_hall, monet)).status_code == 200

    hall = (await client.get(f"{HALLS}/{first_hall}")).json()
    assert hall["works"] == 2 and hall["cover_image_id"] == monet_cover
    assert [(e["work"]["id_"], e["caption"]) for e in hall["exhibits"]] == [
        (monet, "Отсюда название"),
        (renoir, None),
    ]
    assert (await read_work(client, monet))["hall_ids"] == [first_hall]

    await client.patch(f"{HALLS}/{first_hall}/works/{renoir}", json={"position": 0})
    await client.patch(f"{HALLS}/{first_hall}", json={"cover_work_id": renoir})
    hall = (await client.get(f"{HALLS}/{first_hall}")).json()
    assert [e["work"]["id_"] for e in hall["exhibits"]] == [renoir, monet]
    assert [e["position"] for e in hall["exhibits"]] == [0, 1]
    assert hall["cover_image_id"] == renoir_cover

    removed = await client.delete(f"{HALLS}/{first_hall}/works/{monet}")
    assert removed.status_code == 200
    again = await client.delete(f"{HALLS}/{first_hall}/works/{monet}")
    assert again.status_code == 404

    assert (await client.delete(f"{HALLS}/{first_hall}")).status_code == 200
    assert (await client.get(f"{HALLS}/{first_hall}")).status_code == 404
    assert (await read_work(client, renoir))["hall_ids"] == []


@pytest.mark.anyio
async def test_hang_rejects_missing_hall_or_work(client):
    """
    Не вешать работу в несуществующий зал и не вешать несуществующую работу
    """
    hall_id = await create_hall(client, "Пустой")
    work_id = await create_work(client, title="Работа")
    assert (await hang(client, str(uuid4()), work_id)).status_code == 404
    assert (await hang(client, hall_id, str(uuid4()))).status_code == 404
    missing = await client.patch(f"{HALLS}/{hall_id}/works/{work_id}", json={"position": 1})
    assert missing.status_code == 404


@pytest.mark.anyio
async def test_concurrent_hanging_gets_distinct_positions(client):
    """
    Одновременные добавления в один зал получают разные места
    """
    hall_id = await create_hall(client, "Очередь")
    works = [await create_work(client, title=f"Работа {index}") for index in range(5)]
    responses = await asyncio.gather(*(hang(client, hall_id, work) for work in works))
    assert all(response.status_code == 200 for response in responses)
    hall = (await client.get(f"{HALLS}/{hall_id}")).json()
    assert sorted(exhibit["position"] for exhibit in hall["exhibits"]) == [0, 1, 2, 3, 4]


@pytest.mark.anyio
async def test_hall_cover_is_reset_when_its_work_is_removed(client):
    """
    Снятая из зала работа перестаёт быть его обложкой; работа не из зала обложкой не становится
    """
    hall_id = await create_hall(client, "Обложка")
    first = await create_work(client, title="Первая")
    first_cover = await add_image(client, first)
    second = await create_work(client, title="Вторая")
    second_cover = await add_image(client, second)
    outsider = await create_work(client, title="Чужая")
    await add_image(client, outsider)
    await hang(client, hall_id, first)
    await hang(client, hall_id, second)

    await client.patch(f"{HALLS}/{hall_id}", json={"cover_work_id": outsider})
    assert (await client.get(f"{HALLS}/{hall_id}")).json()["cover_image_id"] == first_cover

    await client.patch(f"{HALLS}/{hall_id}", json={"cover_work_id": second})
    assert (await client.get(f"{HALLS}/{hall_id}")).json()["cover_image_id"] == second_cover

    assert (await client.delete(f"{HALLS}/{hall_id}/works/{second}")).status_code == 200
    hall = (await client.get(f"{HALLS}/{hall_id}")).json()
    assert hall["cover_work_id"] is None
    assert hall["cover_image_id"] == first_cover


@pytest.mark.anyio
async def test_concurrent_reordering_keeps_positions_consistent(client):
    """
    Одновременные перестановки изображений и залов не падают и нумеруют места подряд
    """
    work_id = await create_work(client, title="Детали")
    images = [await add_image(client, work_id) for _ in range(5)]
    responses = await asyncio.gather(
        *(client.patch(f"{IMAGES}/{image}", json={"position": 0}) for image in images)
    )
    assert all(response.status_code == 200 for response in responses)
    positions = [image["position"] for image in (await read_work(client, work_id))["images"]]
    assert positions == [0, 1, 2, 3, 4]

    halls = [await create_hall(client, f"Зал {index}") for index in range(5)]
    responses = await asyncio.gather(
        *(client.patch(f"{HALLS}/{hall}", json={"position": 0}) for hall in reversed(halls))
    )
    assert all(response.status_code == 200 for response in responses)
    listed = (await client.get(HALLS)).json()
    assert sorted(hall["position"] for hall in listed) == [0, 1, 2, 3, 4]
