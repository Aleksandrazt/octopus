"""
Проверки хранилища изображений и API дневника
"""

import asyncio
import hashlib
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from alembic import command
from alembic.config import Config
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
from services.diary.schema.entry import MAX_TAGS_PER_PHOTO, EntryListQuery, UpdateEntry, UpdatePhoto
from services.diary.schema.template import CreateTemplate, TemplateField
from services.diary.service import (
    ERROR_FUTURE_ENTRY,
    FutureEntryError,
    anniversary_days,
    calendar_days,
    check_entry_date,
    latest_entry_day,
    media_rules,
)
from services.diary.template_policy import InvalidValuesError, TemplateRules
from tests.postgres import ROOT, migrate_service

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
    photo = SimpleNamespace(id_=uuid4(), content_type="image/png", day_cover=False)
    video = SimpleNamespace(id_=uuid4(), content_type="video/mp4", day_cover=False)
    day = date(2026, 3, 8)
    entries = [
        SimpleNamespace(entry_date=day, template_id=None, photos=[]),
        SimpleNamespace(entry_date=day, template_id=None, photos=[video, photo, video]),
        SimpleNamespace(entry_date=date(2026, 3, 1), template_id=None, photos=[]),
        SimpleNamespace(entry_date=date(2026, 3, 2), template_id=None, photos=[video]),
    ]
    days = calendar_days(entries)
    assert [(item.entry_date, item.entries, item.photos, item.videos) for item in days] == [
        (date(2026, 3, 1), 1, 0, 0),
        (date(2026, 3, 2), 1, 0, 1),
        (day, 2, 1, 2),
    ]
    assert days[0].cover_id is None and days[1].cover_id is None
    assert days[2].cover_id == photo.id_


def test_calendar_cover_skips_hidden_templates():
    """
    Не брать обложкой фото записи скрытого типа, но считать его среди фото дня
    """
    body, plain = uuid4(), uuid4()
    figure = SimpleNamespace(id_=uuid4(), content_type="image/png", day_cover=False)
    walk = SimpleNamespace(id_=uuid4(), content_type="image/jpeg", day_cover=False)
    day = date(2026, 3, 8)
    only_body = [SimpleNamespace(entry_date=day, template_id=body, photos=[figure])]
    [hidden_day] = calendar_days(only_body, {body})
    assert (hidden_day.photos, hidden_day.cover_id) == (1, None)
    both = [*only_body, SimpleNamespace(entry_date=day, template_id=plain, photos=[walk])]
    [mixed_day] = calendar_days(both, {body})
    assert (mixed_day.photos, mixed_day.cover_id) == (2, walk.id_)


def test_calendar_cover_prefers_chosen_photo():
    """
    Взять обложкой дня выбранное фото из любой записи дня, даже скрытого типа
    """
    hidden = uuid4()
    first = SimpleNamespace(id_=uuid4(), content_type="image/png", day_cover=False)
    chosen = SimpleNamespace(id_=uuid4(), content_type="image/png", day_cover=True)
    day = date(2026, 3, 8)
    entries = [
        SimpleNamespace(entry_date=day, template_id=None, photos=[first]),
        SimpleNamespace(entry_date=day, template_id=hidden, photos=[chosen]),
    ]
    [cover_day] = calendar_days(entries, {hidden})
    assert cover_day.cover_id == chosen.id_


def test_photo_tags_are_normalized():
    """
    Привести теги к нижнему регистру, убрать пробелы и повторы, ограничить число
    """
    assert UpdatePhoto(tags=[" Море ", "море", "Кот"]).tags == ["море", "кот"]
    assert UpdatePhoto(tags=["#Море", "море"]).tags == ["море"]
    with pytest.raises(ValidationError):
        UpdatePhoto(tags=[" "])
    with pytest.raises(ValidationError):
        UpdatePhoto(tags=["#"])
    with pytest.raises(ValidationError):
        UpdatePhoto(tags=[f"t{index}" for index in range(MAX_TAGS_PER_PHOTO + 1)])


def test_template_rules_check_values_by_field_kind():
    """
    Принять число в числовом поле и текст в текстовом, отклонить чужие поля и виды
    """
    rules = TemplateRules(
        fields=[
            TemplateField(id="weight", label="Вес", unit="кг"),
            TemplateField(id="mood", label="Самочувствие", kind="text"),
        ]
    )
    rules.check({"weight": 61.5, "mood": "бодро"})
    rules.check({})
    for values in ({"waist": 70}, {"weight": "много"}, {"mood": 5}, {"weight": True}):
        with pytest.raises(InvalidValuesError):
            rules.check(values)


def test_template_rules_check_list_rows_by_columns():
    """
    Принять строки списка со значениями своих колонок и отклонить чужие колонки и виды
    """
    exercises = TemplateField(
        id="exercises",
        label="Упражнения",
        kind="list",
        columns=[
            {"id": "name", "label": "Упражнение", "kind": "text"},
            {"id": "reps", "label": "Повторы"},
        ],
    )
    rules = TemplateRules(fields=[exercises])
    rules.check({"exercises": [{"name": "Присед", "reps": 10}, {"name": "Тяга"}]})
    rules.check({"exercises": []})
    for value in ("Присед", [{"name": 5}], [{"sets": 3}], ["Присед"]):
        with pytest.raises(InvalidValuesError):
            rules.check({"exercises": value})
    with pytest.raises(ValidationError):
        TemplateField(label="Упражнения", kind="list")
    with pytest.raises(ValidationError):
        TemplateField(label="Вес", columns=[{"label": "Кг"}])


def test_template_rules_reject_numbers_out_of_bounds():
    """
    Отклонить отрицательные подходы и вес «99 999 999 кг»: числа от 0, вес в кг — до 1000
    """
    exercises = TemplateField(
        id="exercises",
        label="Упражнения",
        kind="list",
        columns=[
            {"id": "name", "label": "Упражнение", "kind": "text"},
            {"id": "sets", "label": "Подходы"},
            {"id": "weight", "label": "Рабочий вес", "unit": "кг"},
        ],
    )
    rules = TemplateRules(fields=[exercises, TemplateField(id="steps", label="Шаги")])
    rules.check({"exercises": [{"name": "Присед", "sets": 0, "weight": 1000}], "steps": 30000})
    for values in (
        {"exercises": [{"name": "Присед", "sets": -3}]},
        {"exercises": [{"name": "Присед", "weight": 99_999_999}]},
        {"exercises": [{"name": "Присед", "weight": 1000.5}]},
        {"steps": 1_000_001},
        {"steps": -1},
    ):
        with pytest.raises(InvalidValuesError, match="вне допустимых границ"):
            rules.check(values)


def test_entry_date_must_not_be_in_future():
    """
    Принять запись за сегодня и прошлое, отклонить день после последнего допустимого
    """
    latest = date(2026, 12, 20)
    check_entry_date(date(2026, 12, 20), latest)
    check_entry_date(date(2020, 1, 1), latest)
    with pytest.raises(FutureEntryError):
        check_entry_date(date(2026, 12, 21), latest)
    # Запас в день: у пользователя восточнее UTC завтрашний по UTC день уже наступил
    assert latest_entry_day() == datetime.now(UTC).date() + timedelta(days=1)


@pytest.mark.anyio
async def test_diary_rejects_entry_in_future(migrated_postgres, tmp_path, monkeypatch):
    """
    Создание и перенос записи на день, который ещё не наступил, отклоняются с понятным текстом
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    monkeypatch.setattr("services.diary.service.latest_entry_day", lambda: date(2026, 12, 20))
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        future = await client.post("/diary/entries", json={"entry_date": "2026-12-21"})
        assert future.status_code == 422
        assert future.json()["detail"] == ERROR_FUTURE_ENTRY
        created = await client.post("/diary/entries", json={"entry_date": "2026-12-20"})
        entry_id = created.json()["id"]
        moved = await client.patch(f"/diary/entries/{entry_id}", json={"entry_date": "2027-01-01"})
        assert moved.status_code == 422
        await client.delete(f"/diary/entries/{entry_id}")


def test_template_choice_groups_and_preset_are_checked():
    """
    Проверить варианты выбора, группировку строк по колонке-выбору и строки плана
    """
    group = {"id": "g", "label": "Группа", "kind": "choice", "options": ["Ноги", "Пресс"]}
    name = {"id": "n", "label": "Упражнение", "kind": "text"}
    exercises = TemplateField(
        id="ex",
        label="Упражнения",
        kind="list",
        columns=[name, group],
        group_by="g",
        preset=[{"n": "Присед", "g": "Ноги"}],
    )
    sore = TemplateField(id="legs", label="Ноги", kind="choice", options=["нет", "есть"])
    rules = TemplateRules(fields=[exercises, sore])
    rules.check({"ex": [{"n": "Планка", "g": "Пресс"}], "legs": "есть"})
    for values in ({"ex": [{"g": "Плечи"}]}, {"legs": "сильная"}, {"legs": 1}):
        with pytest.raises(InvalidValuesError):
            rules.check(values)
    invalid_fields = [
        {"label": "Ноги", "kind": "choice"},
        {"label": "Ноги", "kind": "choice", "options": ["нет", "Нет"]},
        {"label": "Вес", "kind": "number", "options": ["кг"]},
        {"label": "Вес", "group_by": "g"},
        {"label": "Упражнения", "kind": "list", "columns": [name, group], "group_by": "n"},
        {"label": "Упражнения", "kind": "list", "columns": [name], "preset": [{"n": 1}]},
        {"label": "Упражнения", "kind": "list", "columns": [group], "preset": [{"g": "Спина"}]},
    ]
    for field in invalid_fields:
        with pytest.raises(ValidationError):
            TemplateField.model_validate(field)


def test_template_fields_get_ids_and_must_differ():
    """
    Выдать полям идентификаторы и не допустить повторов подписей и идентификаторов
    """
    template = CreateTemplate(name="Спорт", fields=[{"label": "Вес"}, {"label": "Талия"}])
    assert len({field.id for field in template.fields}) == 2
    assert template.show_in_memories is False
    with pytest.raises(ValidationError):
        CreateTemplate(name="Спорт", fields=[{"label": "Вес"}, {"label": " вес "}])
    with pytest.raises(ValidationError):
        CreateTemplate(
            name="Спорт", fields=[{"id": "a", "label": "Вес"}, {"id": "a", "label": "Б"}]
        )
    with pytest.raises(ValidationError):
        CreateTemplate(name="Спорт", fields=[])


def test_template_rules_build_title_from_pattern():
    """
    Собрать заголовок из даты и значений полей по подписям без учёта регистра
    """
    fields = [
        TemplateField(id="music", label="Подо что танцую", kind="text"),
        TemplateField(id="weight", label="Вес", unit="кг"),
    ]
    day = date(2026, 12, 15)
    assert TemplateRules(fields=fields).title(day, {"music": "Paparazzi"}) is None
    by_pattern = TemplateRules(fields=fields, title_pattern="Замер от {дата}: {вес} кг")
    assert by_pattern.title(day, {"weight": 61.5}) == "Замер от 15 декабря 2026: 61,5 кг"
    assert by_pattern.title(day, {"weight": 62}) == "Замер от 15 декабря 2026: 62 кг"
    song = TemplateRules(fields=fields, title_pattern="{Подо что танцую}")
    assert song.title(day, {"music": "Paparazzi"}) == "Paparazzi"
    assert song.title(day, {}) is None


def test_title_pattern_uses_known_scalar_fields():
    """
    Не принять заголовок с подстановкой неизвестного поля или списка
    """
    fields = [
        {"label": "Вес"},
        {"label": "Упражнения", "kind": "list", "columns": [{"label": "Повторы"}]},
    ]
    template = CreateTemplate(name="Тело", fields=fields, title_pattern="Замер {Дата}, {вес}")
    assert template.title_pattern == "Замер {Дата}, {вес}"
    for pattern in ("{Талия}", "{Упражнения}"):
        with pytest.raises(ValidationError, match="В заголовке нет таких полей"):
            CreateTemplate(name="Тело", fields=fields, title_pattern=pattern)


def test_update_entry_reports_value_changes():
    """
    Проверять значения только при смене шаблона или значений
    """
    assert not UpdateEntry(title="Утро").changes_values()
    assert UpdateEntry(values={}).changes_values()
    assert UpdateEntry(template_id=None).changes_values()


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
    # Тесты разводят данные по далёким годам, поэтому запрет будущих дат здесь снят
    monkeypatch.setattr("services.diary.service.latest_entry_day", lambda: date.max)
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
async def test_diary_day_cover_is_chosen_across_entries(client):
    """
    Сделать обложкой дня фото второй записи; прежний выбор снимается, видео не подходит
    """
    ids = await create_entries(client, "2041-04-05", "2041-04-05", "2041-04-06")
    try:
        first = await client.post(f"/diary/entries/{ids[0]}/photos", files={"file": ("a", PNG)})
        second = await client.post(f"/diary/entries/{ids[1]}/photos", files={"file": ("b", JPEG)})
        other_day = await client.post(f"/diary/entries/{ids[2]}/photos", files={"file": ("c", PNG)})
        video = await client.post(f"/diary/entries/{ids[1]}/photos", files={"file": ("v", MP4)})
        first_id, second_id = first.json()["id"], second.json()["id"]

        async def covers() -> dict[str, str | None]:
            month = await client.get("/diary/calendar", params={"year": 2041, "month": 4})
            return {day["entry_date"]: day["cover_url"] for day in month.json()}

        assert (await covers())["2041-04-05"] == f"/diary/photos/{first_id}/content"
        for _ in range(2):
            chosen = await client.put(f"/diary/photos/{second_id}/day-cover")
            assert chosen.status_code == 200
        assert (await covers())["2041-04-05"] == f"/diary/photos/{second_id}/content"
        entry = (await client.get(f"/diary/entries/{ids[1]}")).json()
        assert [photo["day_cover"] for photo in entry["photos"]] == [True, False]

        assert (await client.put(f"/diary/photos/{first_id}/day-cover")).status_code == 200
        day_covers = await covers()
        assert day_covers["2041-04-05"] == f"/diary/photos/{first_id}/content"
        # Выбор в одном дне не трогает обложку соседнего
        assert day_covers["2041-04-06"] == f"/diary/photos/{other_day.json()['id']}/content"

        refused = await client.put(f"/diary/photos/{video.json()['id']}/day-cover")
        assert refused.status_code == 422
        missing = await client.put(f"/diary/photos/{uuid4()}/day-cover")
        assert missing.status_code == 404

        # Удалённая обложка уступает место первому оставшемуся фото дня
        assert (await client.delete(f"/diary/photos/{first_id}")).status_code == 200
        assert (await covers())["2041-04-05"] == f"/diary/photos/{second_id}/content"
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_diary_moved_entry_does_not_take_day_cover(client):
    """
    Перенести запись с выбранной обложкой: новый день сохраняет свою обложку, а прежний
    снова показывает первое фото
    """
    ids = await create_entries(client, "2041-05-01", "2041-05-01", "2041-05-02")
    try:
        first = await client.post(f"/diary/entries/{ids[0]}/photos", files={"file": ("a", PNG)})
        moved = await client.post(f"/diary/entries/{ids[1]}/photos", files={"file": ("b", JPEG)})
        target = await client.post(f"/diary/entries/{ids[2]}/photos", files={"file": ("c", PNG)})
        moved_id = moved.json()["id"]
        assert (await client.put(f"/diary/photos/{moved_id}/day-cover")).status_code == 200
        target_id = target.json()["id"]
        assert (await client.put(f"/diary/photos/{target_id}/day-cover")).status_code == 200

        patched = await client.patch(f"/diary/entries/{ids[1]}", json={"entry_date": "2041-05-02"})
        assert patched.status_code == 200

        month = await client.get("/diary/calendar", params={"year": 2041, "month": 5})
        covers = {day["entry_date"]: day["cover_url"] for day in month.json()}
        assert covers == {
            "2041-05-01": f"/diary/photos/{first.json()['id']}/content",
            "2041-05-02": f"/diary/photos/{target_id}/content",
        }
        entry = (await client.get(f"/diary/entries/{ids[1]}")).json()
        assert [photo["day_cover"] for photo in entry["photos"]] == [False]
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


@pytest.mark.anyio
async def test_diary_photo_tag_without_hash_is_found(client):
    """
    Тег «#море» сохраняется как «море», и поиск по «море» находит фото
    """
    sea = f"море-{uuid4().hex[:8]}"
    [entry_id] = await create_entries(client, "2046-09-01")
    try:
        uploaded = await client.post(
            f"/diary/entries/{entry_id}/photos",
            files={"file": ("a.png", PNG)},
            data={"tags": [f"#{sea}"]},
        )
        assert uploaded.status_code == 201
        for tag in (sea, f"#{sea}"):
            found = (await client.get("/diary/photos", params={"tag": tag})).json()
            assert [item["id_"] for item in found] == [uploaded.json()["id"]]
            assert found[0]["tags"] == [sea]
    finally:
        await client.post("/diary/entries/bulk-delete", json=[entry_id])


def upgrade_diary_from(revision: str) -> None:
    """
    Откатить миграции Diary до ревизии и снова применить их дважды
    """
    config = Config(str(ROOT / "services/diary/alembic.ini"))
    command.downgrade(config, revision)
    command.upgrade(config, "head")
    command.upgrade(config, "head")


@pytest.mark.anyio
async def test_migration_removes_hash_from_saved_tags(client):
    """
    Миграция снимает решётку у сохранённых тегов, убирает повторы и не трогает прочие фото
    """
    sea, cat = f"море-{uuid4().hex[:8]}", f"кот-{uuid4().hex[:8]}"
    [entry_id] = await create_entries(client, "2046-09-02")
    engine = DatabaseEngine(database_url())
    try:
        hashed = await client.post(
            f"/diary/entries/{entry_id}/photos", files={"file": ("a.png", PNG)}
        )
        plain = await client.post(
            f"/diary/entries/{entry_id}/photos",
            files={"file": ("b.jpg", JPEG)},
            data={"tags": [cat]},
        )
        hashed_id, plain_id = hashed.json()["id"], plain.json()["id"]
        saved = [f"#{sea}", sea, "#", f"#{cat}", cat]
        async with engine.transaction() as session:
            await session.execute(
                text("UPDATE diary.photos SET tags = :tags WHERE id = :id"),
                {"tags": saved, "id": hashed_id},
            )
        await asyncio.to_thread(upgrade_diary_from, "0006_workout_plan_soreness")
        photos = (await client.get(f"/diary/entries/{entry_id}")).json()["photos"]
        assert {photo["id_"]: photo["tags"] for photo in photos} == {
            hashed_id: [sea, cat],
            plain_id: [cat],
        }
        found = (await client.get("/diary/photos", params={"tag": sea})).json()
        assert [item["id_"] for item in found] == [hashed_id]
    finally:
        await engine.dispose()
        await client.post("/diary/entries/bulk-delete", json=[entry_id])


async def photo_order(client, entry_id: str) -> list[tuple[str, int]]:
    """
    Фото записи по порядку вместе с их местами
    """
    entry = (await client.get(f"/diary/entries/{entry_id}")).json()
    return [(photo["id_"], photo["position"]) for photo in entry["photos"]]


@pytest.mark.anyio
async def test_photo_position_repeat_and_concurrent_moves(client):
    """
    Перестановка фото нумерует фото записи подряд; повтор и одновременные правки
    не дают одинаковых мест
    """
    [entry_id] = await create_entries(client, "2046-09-03")
    try:
        ids = []
        for index in range(3):
            uploaded = await client.post(
                f"/diary/entries/{entry_id}/photos",
                files={"file": (f"{index}.png", PNG + bytes([index]))},
            )
            ids.append(uploaded.json()["id"])
        first, second, third = ids
        for _ in range(2):
            moved = await client.patch(f"/diary/photos/{third}", json={"position": 0})
            assert moved.status_code == 200
            assert await photo_order(client, entry_id) == [(third, 0), (first, 1), (second, 2)]

        responses = await asyncio.gather(
            client.patch(f"/diary/photos/{third}", json={"position": 9}),
            client.patch(f"/diary/photos/{first}", json={"position": 0}),
            client.patch(f"/diary/photos/{second}", json={"position": 1}),
        )
        assert all(response.status_code == 200 for response in responses)
        order = await photo_order(client, entry_id)
        assert sorted(photo_id for photo_id, _ in order) == sorted(ids)
        assert [position for _, position in order] == [0, 1, 2]
        missing = await client.patch(f"/diary/photos/{uuid4()}", json={"position": 0})
        assert missing.status_code == 404
    finally:
        await client.post("/diary/entries/bulk-delete", json=[entry_id])


async def create_template(client, **fields) -> str:
    """
    Создать шаблон с уникальным названием и вернуть его UUID
    """
    body = {"name": f"Спорт {uuid4().hex[:8]}", "fields": [], **fields}
    created = await client.post("/diary/templates", json=body)
    assert created.status_code == 201, created.text
    return created.json()["id"]


@pytest.mark.anyio
async def test_diary_template_entries_track_progress(client):
    """
    Создать шаблон, вести по нему записи со значениями и получить их историю по шаблону
    """
    fields = [
        {"id": "weight", "label": "Вес", "unit": "кг"},
        {"id": "note", "label": "Комментарий", "kind": "text"},
    ]
    template_id = await create_template(client, fields=fields)
    url = f"/diary/templates/{template_id}"
    ids = []
    try:
        template = (await client.get(url)).json()
        assert template["fields"][0] == {
            **fields[0],
            "kind": "number",
            "columns": None,
            "options": None,
            "group_by": None,
            "preset": None,
        }
        assert template["show_in_memories"] is False

        for day, weight in (("2047-01-10", 62), ("2047-01-01", 63.5)):
            created = await client.post(
                "/diary/entries",
                json={"entry_date": day, "template_id": template_id, "values": {"weight": weight}},
            )
            assert created.status_code == 201, created.text
            ids.append(created.json()["id"])
        ids.append(
            (await client.post("/diary/entries", json={"entry_date": "2047-01-05"})).json()["id"]
        )

        history = await client.get(
            "/diary/entries", params={"template_id": template_id, "direction": "asc"}
        )
        items = history.json()["items"]
        assert [(item["entry_date"], item["values"]) for item in items] == [
            ("2047-01-01", {"weight": 63.5}),
            ("2047-01-10", {"weight": 62.0}),
        ]
        assert all(item["template_id"] == template_id for item in items)
        plain = (await client.get(f"/diary/entries/{ids[2]}")).json()
        assert (plain["template_id"], plain["values"]) == (None, {})

        changed = await client.patch(
            f"/diary/entries/{ids[0]}", json={"values": {"weight": 61, "note": "после отпуска"}}
        )
        assert changed.status_code == 200
        title_only = await client.patch(f"/diary/entries/{ids[0]}", json={"title": "Замер"})
        assert title_only.status_code == 200
        entry = (await client.get(f"/diary/entries/{ids[0]}")).json()
        assert entry["values"] == {"weight": 61.0, "note": "после отпуска"}
        assert entry["title"] == "Замер"

        renamed = await client.patch(url, json={"fields": [{**fields[0], "label": "Вес утром"}]})
        assert renamed.status_code == 200
        assert (await client.get(url)).json()["fields"][0]["label"] == "Вес утром"
        # Значение убранного поля остаётся в записи, пока её значения не меняют
        assert (await client.get(f"/diary/entries/{ids[0]}")).json()["values"]["note"]
        listed = (await client.get("/diary/templates")).json()
        assert template_id in {item["id_"] for item in listed}
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)
        await client.delete(url)


@pytest.mark.anyio
async def test_diary_template_values_are_validated(client):
    """
    Отклонить значения не по шаблону, несуществующий шаблон и значения у обычной записи
    """
    template_id = await create_template(client, fields=[{"id": "reps", "label": "Повторы"}])
    entry_id = None
    try:
        day = {"entry_date": "2047-02-01"}
        cases = [
            {**day, "template_id": template_id, "values": {"reps": "много"}},
            {**day, "template_id": template_id, "values": {"sets": 3}},
            {**day, "template_id": str(uuid4())},
            {**day, "values": {"reps": 10}},
        ]
        for body in cases:
            assert (await client.post("/diary/entries", json=body)).status_code == 422, body

        entry_id = (
            await client.post("/diary/entries", json={**day, "template_id": template_id})
        ).json()["id"]
        bad_patch = await client.patch(f"/diary/entries/{entry_id}", json={"values": {"x": 1}})
        assert bad_patch.status_code == 422
        to_plain = await client.patch(f"/diary/entries/{entry_id}", json={"template_id": None})
        assert to_plain.status_code == 200
        missing = await client.patch(f"/diary/entries/{uuid4()}", json={"values": {}})
        assert missing.status_code == 404
    finally:
        if entry_id:
            await client.post("/diary/entries/bulk-delete", json=[entry_id])
        await client.delete(f"/diary/templates/{template_id}")


@pytest.mark.anyio
async def test_diary_template_name_and_delete_rules(client):
    """
    Не дать завести два шаблона с одним названием и удалить шаблон с записями
    """
    name = f"Замеры {uuid4().hex[:8]}"
    fields = [{"label": "Талия", "unit": "см"}]
    template_id = await create_template(client, name=name, fields=fields)
    url = f"/diary/templates/{template_id}"
    entry_id = None
    try:
        same = await client.post("/diary/templates", json={"name": name.upper(), "fields": fields})
        assert same.status_code == 409 and "названием" in same.json()["detail"]

        entry_id = (
            await client.post(
                "/diary/entries", json={"entry_date": "2047-03-01", "template_id": template_id}
            )
        ).json()["id"]
        in_use = await client.delete(url)
        assert in_use.status_code == 409 and "(1)" in in_use.json()["detail"]
        await client.post("/diary/entries/bulk-delete", json=[entry_id])
        entry_id = None
        assert (await client.delete(url)).status_code == 200
        assert (await client.delete(url)).status_code == 404
        assert (await client.get(url)).status_code == 404
        assert (await client.patch(url, json={"name": "Новое"})).status_code == 404
    finally:
        if entry_id:
            await client.post("/diary/entries/bulk-delete", json=[entry_id])
        await client.delete(url)


@pytest.mark.anyio
async def test_diary_existing_entries(client):
    """
    Отвечать, какие из переданных записей ещё есть: по ответу трекер убирает ссылки
    """
    ids = [
        (await client.post("/diary/entries", json={"entry_date": "2048-07-01"})).json()["id"]
        for _ in range(2)
    ]
    await client.post("/diary/entries/bulk-delete", json=[ids[1]])
    response = await client.post("/diary/entries/existing", json=ids)
    assert response.status_code == 200
    assert response.json() == [ids[0]]
    assert (await client.post("/diary/entries/existing", json=[])).json() == []
    await client.post("/diary/entries/bulk-delete", json=[ids[0]])


@pytest.mark.anyio
async def test_diary_memories_only_plain_entries(client):
    """
    Показывать в воспоминаниях только обычные записи, без записей по шаблонам
    """
    fields = [{"label": "Вес"}]
    hidden = await create_template(client, fields=fields)
    shown = await create_template(client, fields=fields, show_in_memories=True)
    day = "2048-06-15"
    ids = [
        (await client.post("/diary/entries", json={"entry_date": day, **extra})).json()["id"]
        for extra in ({}, {"template_id": hidden}, {"template_id": shown})
    ]
    try:
        found = await client.get("/diary/memories/on-this-day", params={"on": "2049-06-15"})
        assert {item["id_"] for item in found.json()} & set(ids) == {ids[0]}
        memories = await client.get("/diary/memories/random", params={"limit": 20})
        assert not {item["id_"] for item in memories.json()} & {ids[1], ids[2]}

        # Фото записи скрытого типа считается, но обложкой дня не становится
        await client.post(f"/diary/entries/{ids[1]}/photos", files={"file": ("a", PNG)})
        month = await client.get("/diary/calendar", params={"year": 2048, "month": 6})
        [cell] = [item for item in month.json() if item["entry_date"] == day]
        assert (cell["photos"], cell["cover_url"]) == (1, None)

        assert (
            await client.patch(f"/diary/templates/{hidden}", json={"show_in_memories": True})
        ).status_code == 200
        found = await client.get("/diary/memories/on-this-day", params={"on": "2049-06-15"})
        assert {item["id_"] for item in found.json()} & set(ids) == {ids[0]}
    finally:
        await client.post("/diary/entries/bulk-delete", json=ids)
        for template_id in (hidden, shown):
            await client.delete(f"/diary/templates/{template_id}")


@pytest.mark.anyio
async def test_diary_default_templates(client):
    """
    Создать при миграции типы записей по умолчанию и вести по ним записи
    """
    templates = {item["name"]: item for item in (await client.get("/diary/templates")).json()}
    assert {"Цитата", "Танцы", "Музыка", "Состояние тела", "Спорт"} <= templates.keys()
    assert templates["Цитата"]["display"] == "quote"
    assert templates["Танцы"]["required_media"] == "video"
    assert templates["Состояние тела"]["required_media"] == "photo"
    assert templates["Состояние тела"]["title_pattern"] == "Замер от {дата}"
    assert [field["id"] for field in templates["Состояние тела"]["fields"]] == [
        "weight",
        "waist",
        "hips",
    ]
    assert templates["Цитата"]["title_pattern"] is None
    [exercises] = templates["Спорт"]["fields"]
    assert exercises["kind"] == "list"
    assert [column["id"] for column in exercises["columns"]] == [
        "name",
        "group",
        "sets",
        "reps",
        "weight",
        "weight_mode",
    ]
    assert exercises["group_by"] == "group"
    groups = exercises["columns"][1]["options"]
    assert groups == ["Ноги", "Руки", "Пресс", "Спина"]
    soreness = templates["Крепатура"]
    assert templates["Спорт"]["follow_up_template_id"] == soreness["id_"]
    # Вопросы крепатуры подписаны группами мышц: по ним сравнения сопоставляют ответы
    assert [field["label"] for field in soreness["fields"]] == groups
    assert {field["kind"] for field in soreness["fields"]} == {"choice"}

    created = await client.post(
        "/diary/entries",
        json={
            "entry_date": "2049-01-01",
            "template_id": templates["Спорт"]["id_"],
            "values": {
                "exercises": [
                    {"name": "Присед", "group": "Ноги", "sets": 3, "reps": 10, "weight": 50},
                    {"name": "Мёртвый жук", "weight": 3, "weight_mode": "на каждую руку"},
                ]
            },
        },
    )
    assert created.status_code == 201, created.text
    entry_id = created.json()["id"]
    try:
        entry = (await client.get(f"/diary/entries/{entry_id}")).json()
        assert entry["values"]["exercises"] == [
            {"name": "Присед", "group": "Ноги", "sets": 3.0, "reps": 10.0, "weight": 50.0},
            {"name": "Мёртвый жук", "weight": 3.0, "weight_mode": "на каждую руку"},
        ]
        assert entry["title"] == "Тренировка 1 января 2049"
    finally:
        await client.post("/diary/entries/bulk-delete", json=[entry_id])


@pytest.mark.anyio
async def test_diary_template_follow_up_is_checked(client):
    """
    Сохранить тип записи следующего дня, отклонить несуществующий и сам шаблон
    и сбросить ссылку при удалении типа следующего дня
    """
    fields = [{"label": "Ноги", "kind": "choice", "options": ["нет", "есть"]}]
    follow_up = await client.post("/diary/templates", json={"name": "Отклик", "fields": fields})
    assert follow_up.status_code == 201, follow_up.text
    follow_up_id = follow_up.json()["id"]
    missing = await client.post(
        "/diary/templates",
        json={"name": "Зал", "fields": fields, "follow_up_template_id": str(uuid4())},
    )
    assert missing.status_code == 422
    assert missing.json()["detail"] == "Типа записи для следующего дня нет"
    created = await client.post(
        "/diary/templates",
        json={"name": "Зал", "fields": fields, "follow_up_template_id": follow_up_id},
    )
    assert created.status_code == 201, created.text
    template_id = created.json()["id"]
    try:
        template = (await client.get(f"/diary/templates/{template_id}")).json()
        assert template["follow_up_template_id"] == follow_up_id
        itself = await client.patch(
            f"/diary/templates/{template_id}", json={"follow_up_template_id": template_id}
        )
        assert itself.status_code == 422
        assert (await client.delete(f"/diary/templates/{follow_up_id}")).status_code == 200
        template = (await client.get(f"/diary/templates/{template_id}")).json()
        assert template["follow_up_template_id"] is None
    finally:
        await client.delete(f"/diary/templates/{template_id}")
        await client.delete(f"/diary/templates/{follow_up_id}")


@pytest.mark.anyio
async def test_diary_template_media_and_display_settings(client):
    """
    Сохранить у шаблона обязательное вложение и вид показа и изменить их
    """
    template_id = await create_template(
        client, fields=[{"label": "Автор", "kind": "text"}], display="quote", required_media="photo"
    )
    url = f"/diary/templates/{template_id}"
    try:
        template = (await client.get(url)).json()
        assert (template["display"], template["required_media"]) == ("quote", "photo")
        assert (await client.patch(url, json={"required_media": None})).status_code == 200
        assert (await client.get(url)).json()["required_media"] is None
        assert (await client.patch(url, json={"display": "poster"})).status_code == 422
    finally:
        await client.delete(url)


@pytest.mark.anyio
async def test_diary_entry_title_comes_from_template(client):
    """
    Собирать заголовок записи по шаблону типа при создании и правке, а не брать введённый
    """
    template_id = await create_template(
        client,
        fields=[{"id": "weight", "label": "Вес", "unit": "кг"}],
        title_pattern="Замер от {дата}",
    )
    url = f"/diary/templates/{template_id}"
    created = await client.post(
        "/diary/entries",
        json={
            "entry_date": "2051-03-08",
            "title": "Своё",
            "template_id": template_id,
            "values": {"weight": 60},
        },
    )
    assert created.status_code == 201, created.text
    entry_url = f"/diary/entries/{created.json()['id']}"
    try:
        assert (await client.get(entry_url)).json()["title"] == "Замер от 8 марта 2051"
        moved = await client.patch(entry_url, json={"entry_date": "2051-03-09", "title": "Ещё"})
        assert moved.status_code == 200, moved.text
        assert (await client.get(entry_url)).json()["title"] == "Замер от 9 марта 2051"
        plain = await client.patch(
            entry_url, json={"template_id": None, "values": {}, "title": "Своё"}
        )
        assert plain.status_code == 200, plain.text
        assert (await client.get(entry_url)).json()["title"] == "Своё"
    finally:
        await client.post("/diary/entries/bulk-delete", json=[created.json()["id"]])
        await client.delete(url)


@pytest.mark.anyio
async def test_diary_template_title_pattern_is_checked(client):
    """
    Отклонить заголовок с неизвестным полем при создании шаблона и после правки полей
    """
    rejected = await client.post(
        "/diary/templates",
        json={
            "name": f"Тело {uuid4().hex[:8]}",
            "fields": [{"label": "Вес"}],
            "title_pattern": "{Талия}",
        },
    )
    assert rejected.status_code == 422
    template_id = await create_template(client, fields=[{"label": "Вес"}], title_pattern="{Вес} кг")
    url = f"/diary/templates/{template_id}"
    try:
        renamed = await client.patch(url, json={"fields": [{"label": "Масса"}]})
        assert renamed.status_code == 422
        assert "Вес" in renamed.json()["detail"]
        fixed = await client.patch(
            url, json={"fields": [{"label": "Масса"}], "title_pattern": "{Масса} кг"}
        )
        assert fixed.status_code == 200, fixed.text
        assert (await client.get(url)).json()["title_pattern"] == "{Масса} кг"
        missing = await client.patch(f"/diary/templates/{uuid4()}", json={"title_pattern": None})
        assert missing.status_code == 404
    finally:
        await client.delete(url)
