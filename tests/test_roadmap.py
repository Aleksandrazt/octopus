"""
Проверки сервиса командного центра: планы и баги по сервисам
"""

import asyncio
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from alembic import command
from alembic.config import Config
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from services.common.db.config import database_url
from services.roadmap.enums import Area, TaskKind
from services.roadmap.export import render_markdown
from services.roadmap.main import app
from services.roadmap.schema import CreateTask, UpdateTask
from services.roadmap.service import build_roadmap
from tests.postgres import migrate_service, postgres_exchange

ROOT = Path(__file__).resolve().parents[1]


def record(area: str, text_: str, *, kind: str = "plan", done: bool = False, minute: int = 0):
    """
    Запись хранилища в том виде, в каком её отдаёт репозиторий
    """
    return SimpleNamespace(
        id_=uuid4(),
        kind=kind,
        area=area,
        text=text_,
        done=done,
        updated_at=datetime(2026, 12, 18, 10, minute, tzinfo=UTC),
    )


def test_build_orders_by_area_and_keeps_order_inside():
    """
    Сервисы идут в порядке перечисления, внутри сервиса порядок хранилища не меняется
    """
    records = [
        record("tracker", "Трекер первый"),
        record("notes", "Заметки первый", minute=5),
        record("tracker", "Трекер второй", done=True),
        record("general", "Общее"),
    ]
    roadmap = build_roadmap(records)
    assert [task.text for task in roadmap.tasks] == [
        "Общее",
        "Заметки первый",
        "Трекер первый",
        "Трекер второй",
    ]
    assert roadmap.modified_at == datetime(2026, 12, 18, 10, 5, tzinfo=UTC)
    assert [info.area for info in roadmap.areas] == list(Area)
    assert build_roadmap([]).modified_at is None


def test_export_groups_plans_and_bugs_by_area():
    """
    Выгрузка: планы и баги отдельно, сервисы без записей пропускаются
    """
    roadmap = build_roadmap(
        [
            record("notes", "Перенос между папками"),
            record("notes", "Поиск", done=True),
            record("credentials", "Не сохраняется группа", kind="bug"),
        ]
    )
    assert render_markdown(roadmap) == (
        "# Командный центр «Осьминога»\n\n"
        "## Планы\n\n### Заметки\n\n- [ ] Перенос между папками\n- [x] Поиск\n\n"
        "## Баги\n\n### Учётные данные\n\n- [ ] Не сохраняется группа\n"
    )


@pytest.mark.parametrize("field", ["text", "done", "area", "position"])
def test_update_rejects_null_for_required_fields(field):
    """
    null не сбрасывает обязательные поля: их можно только пропустить
    """
    with pytest.raises(ValidationError):
        UpdateTask(**{field: None})


def test_create_requires_known_area_and_text():
    """
    Неизвестный сервис и пустой текст не проходят контракт
    """
    with pytest.raises(ValidationError):
        CreateTask(area="unknown", text="Пункт")
    with pytest.raises(ValidationError):
        CreateTask(area=Area.NOTES, text="   ")
    assert CreateTask(area=Area.NOTES, text=" Пункт ").kind == TaskKind.PLAN


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Roadmap в тестовой базе
    """
    migrate_service("roadmap", "roadmap")


def execute(*statements: str) -> None:
    """
    Выполнить SQL в тестовой базе
    """
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            for statement in statements:
                connection.execute(text(statement))
    finally:
        engine.dispose()


@pytest.fixture
def empty_roadmap(migrated_postgres):
    """
    Очистить записи командного центра
    """
    execute("TRUNCATE roadmap.tasks, roadmap.projects CASCADE")


@pytest.fixture
def files_dir(tmp_path, monkeypatch):
    """
    Отдельный каталог скриншотов и маленький предел размера файла
    """
    folder = tmp_path / "roadmap"
    monkeypatch.setenv("FILES_DIR", str(folder))
    monkeypatch.setenv("MAX_IMAGE_BYTES", "1024")
    return folder


@pytest.fixture
async def client(empty_roadmap, files_dir):
    """
    Запустить приложение Roadmap с реальной базой
    """
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://roadmap.test"
        ) as client,
    ):
        yield client


async def add(client, area: str, text_: str, **fields) -> str:
    """
    Добавить запись и вернуть её id
    """
    response = await client.post("/roadmap/tasks", json={"area": area, "text": text_, **fields})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def texts(client, area: str, kind: str = "plan") -> list[str]:
    """
    Тексты записей сервиса сверху вниз
    """
    tasks = (await client.get("/roadmap")).json()["tasks"]
    return [task["text"] for task in tasks if task["area"] == area and task["kind"] == kind]


@pytest.mark.anyio
async def test_add_reorder_mark_and_move_tasks(client):
    """
    Новая запись встаёт в конец, position поднимает её, смена сервиса переносит в конец
    """
    first = await add(client, "notes", "Первый")
    await add(client, "notes", "Второй")
    third = await add(client, "notes", "Третий")
    await add(client, "notes", "Баг заметок", kind="bug")

    assert (await client.patch(f"/roadmap/tasks/{third}", json={"position": 0})).status_code == 200
    assert await texts(client, "notes") == ["Третий", "Первый", "Второй"]
    assert await texts(client, "notes", "bug") == ["Баг заметок"]

    await client.patch(f"/roadmap/tasks/{first}", json={"done": True, "text": "Первый готов"})
    await client.patch(f"/roadmap/tasks/{third}", json={"area": "tracker"})
    assert await texts(client, "notes") == ["Первый готов", "Второй"]
    assert await texts(client, "tracker") == ["Третий"]

    top = await add(client, "tracker", "Сверху", position=0)
    assert await texts(client, "tracker") == ["Сверху", "Третий"]
    roadmap = (await client.get("/roadmap")).json()
    assert {task["id_"]: task["done"] for task in roadmap["tasks"]}[first] is True
    assert roadmap["modified_at"] is not None
    assert top in {task["id_"] for task in roadmap["tasks"]}

    assert (await client.delete(f"/roadmap/tasks/{top}")).status_code == 200
    assert await texts(client, "tracker") == ["Третий"]
    markdown = (await client.get("/roadmap/export")).json()["markdown"]
    assert "- [x] Первый готов" in markdown


@pytest.mark.anyio
async def test_reports_missing_and_invalid_tasks(client):
    """
    Нет записи — 404, неизвестный сервис — 422
    """
    missing = uuid4()
    assert (await client.patch(f"/roadmap/tasks/{missing}", json={"done": True})).status_code == 404
    assert (await client.delete(f"/roadmap/tasks/{missing}")).status_code == 404
    response = await client.post("/roadmap/tasks", json={"area": "nowhere", "text": "Пункт"})
    assert response.status_code == 422


def test_migration_moves_items_into_areas(migrated_postgres):
    """
    Переход на список по сервисам сохраняет id, сервис угадывается по разделу, порядок —
    несделанные выше, затем приоритет; разделы без сервиса уходят в «Общее» с названием
    """
    config = Config(str(ROOT / "services/roadmap/alembic.ini"))
    command.downgrade(config, "0001_create_roadmap")
    try:
        execute(
            "INSERT INTO roadmap.parts (id, title, position) VALUES "
            "('00000000-0000-0000-0000-000000000001', 'Планы развития', 0)",
            "INSERT INTO roadmap.sections (id, part_id, title, position) VALUES "
            "('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001',"
            " 'Web UI: дневник', 0),"
            "('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000001',"
            " 'Ачивки', 1)",
            "INSERT INTO roadmap.items (id, section_id, text, status, priority, position) VALUES "
            "('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000011',"
            " 'Сделанное', 'done', NULL, 0),"
            "('00000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-000000000011',"
            " 'Обычное', 'planned', NULL, 1),"
            "('00000000-0000-0000-0000-000000000103', '00000000-0000-0000-0000-000000000011',"
            " 'Важное', 'in_progress', 'high', 2),"
            "('00000000-0000-0000-0000-000000000104', '00000000-0000-0000-0000-000000000012',"
            " 'Значки', 'cancelled', NULL, 0)",
        )
    finally:
        command.upgrade(config, "head")
    engine = create_engine(database_url())
    try:
        with engine.connect() as connection:
            rows = connection.execute(
                text("SELECT id::text, area, text, done FROM roadmap.tasks ORDER BY area, position")
            ).all()
    finally:
        engine.dispose()
    execute("TRUNCATE roadmap.tasks CASCADE")
    assert [tuple(row) for row in rows] == [
        ("00000000-0000-0000-0000-000000000103", "diary", "Важное", False),
        ("00000000-0000-0000-0000-000000000102", "diary", "Обычное", False),
        ("00000000-0000-0000-0000-000000000101", "diary", "Сделанное", True),
        ("00000000-0000-0000-0000-000000000104", "general", "Ачивки: Значки", True),
    ]


def image_positions() -> list[tuple[str, int]]:
    """
    Скриншоты в базе и их места по порядку
    """
    engine = create_engine(database_url())
    try:
        with engine.connect() as connection:
            rows = connection.execute(
                text("SELECT id::text, position FROM roadmap.task_images ORDER BY position, id")
            )
            return [(image_id, position) for image_id, position in rows]
    finally:
        engine.dispose()


def test_migration_renumbers_repeated_image_positions(migrated_postgres):
    """
    Повторы мест скриншотов одной записи перенумеровываются по порядку добавления:
    и при обновлении со старой сборки, и при откате последней миграции
    """
    config = Config(str(ROOT / "services/roadmap/alembic.ini"))
    task = "00000000-0000-0000-0000-000000000201"
    command.downgrade(config, "0003_task_images")
    try:
        execute(
            "INSERT INTO roadmap.tasks (id, kind, area, text)"
            f" VALUES ('{task}', 'bug', 'notes', 'x')",
            "INSERT INTO roadmap.task_images"
            " (id, task_id, content_type, size, position, created_at) VALUES "
            f"('00000000-0000-0000-0000-000000000301', '{task}', 'image/png', 1, 1,"
            " '2026-12-01T10:00:00Z'),"
            f"('00000000-0000-0000-0000-000000000302', '{task}', 'image/png', 1, 2,"
            " '2026-12-01T10:01:00Z'),"
            f"('00000000-0000-0000-0000-000000000303', '{task}', 'image/png', 1, 2,"
            " '2026-12-01T10:02:00Z')",
        )
        command.upgrade(config, "head")
        upgraded = image_positions()
        # После переноса с другого стенда два скриншота могут занимать одно место
        execute("UPDATE roadmap.task_images SET position = 1 WHERE position = 2")
        command.downgrade(config, "0005_projects")
        downgraded = image_positions()
    finally:
        command.upgrade(config, "head")
        execute("TRUNCATE roadmap.tasks CASCADE")
    assert upgraded == downgraded
    assert upgraded == [
        ("00000000-0000-0000-0000-000000000301", 0),
        ("00000000-0000-0000-0000-000000000302", 1),
        ("00000000-0000-0000-0000-000000000303", 2),
    ]


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


async def attach(client, task_id: str, content: bytes = PNG) -> httpx.Response:
    """
    Прикрепить скриншот к записи
    """
    return await client.post(
        f"/roadmap/tasks/{task_id}/images", files={"file": ("shot.png", content)}
    )


async def images_of(client, task_id: str) -> list[str]:
    """
    Id скриншотов записи по порядку
    """
    tasks = (await client.get("/roadmap")).json()["tasks"]
    return next(task["images"] for task in tasks if task["id_"] == task_id)


@pytest.mark.anyio
async def test_bug_keeps_screenshots_in_order_and_drops_them_with_itself(client, files_dir):
    """
    Скриншоты идут по порядку, отдаются файлом и удаляются вместе с записью
    """
    bug = await add(client, "notes", "Не двигается заметка", kind="bug")
    first = (await attach(client, bug)).json()["id"]
    second = (await attach(client, bug)).json()["id"]
    assert await images_of(client, bug) == [first, second]

    content = await client.get(f"/roadmap/images/{first}/content")
    assert content.status_code == 200
    assert content.headers["content-type"] == "image/png"
    assert content.content == PNG

    assert (await client.delete(f"/roadmap/images/{first}")).status_code == 200
    assert await images_of(client, bug) == [second]
    assert not (files_dir / first).exists()

    assert (await client.delete(f"/roadmap/tasks/{bug}")).status_code == 200
    assert not (files_dir / second).exists()
    assert (await client.get(f"/roadmap/images/{second}/content")).status_code == 404


@pytest.mark.anyio
async def test_new_screenshot_after_deleting_first_takes_free_place(client):
    """
    Скриншоты 0, 1, 2, первый удалён: новый встаёт после последнего, места не повторяются
    """
    bug = await add(client, "notes", "Баг со скриншотами", kind="bug")
    first, second, third = [(await attach(client, bug)).json()["id"] for _ in range(3)]
    assert (await client.delete(f"/roadmap/images/{first}")).status_code == 200
    fourth = (await attach(client, bug)).json()["id"]
    assert await images_of(client, bug) == [second, third, fourth]
    engine = create_engine(database_url())
    try:
        with engine.connect() as connection:
            positions = connection.execute(
                text("SELECT position FROM roadmap.task_images WHERE task_id = :task"),
                {"task": bug},
            ).scalars()
            assert sorted(positions) == [1, 2, 3]
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_import_keeps_screenshots_added_on_both_stands(client, tmp_path):
    """
    Скриншоты, добавленные к одной записи на двух стендах, после переноса остаются оба
    """
    bug = await add(client, "notes", "Баг", kind="bug")
    archived = (await attach(client, bug)).json()["id"]
    exchange = postgres_exchange()

    def path(name: str) -> Path:
        """
        Файл выгруженной таблицы
        """
        return tmp_path / f"{name}.csv"

    exported = exchange.export({"roadmap": "roadmap"}, lambda _, name: path(name))["roadmap"]
    await client.delete(f"/roadmap/images/{archived}")
    local = (await attach(client, bug)).json()["id"]

    plan = exchange.plan("roadmap", exported.tables, allow_partial=False)
    exchange.merge("roadmap", plan, path, {}, dry_run=False)

    # Место у обоих одно, поэтому первым идёт добавленный раньше
    assert await images_of(client, bug) == [archived, local]


@pytest.mark.anyio
async def test_screenshot_upload_rejects_bad_files_and_missing_task(client, files_dir, monkeypatch):
    """
    Не картинка и слишком большой файл — 4xx без файла на диске; записи нет — 404
    """
    bug = await add(client, "notes", "Баг", kind="bug")
    assert (await attach(client, bug, b"not an image at all, just text")).status_code == 415
    assert (await attach(client, bug, PNG + b"\x00" * 2048)).status_code == 413
    assert (await attach(client, str(uuid4()))).status_code == 404
    assert (await client.delete(f"/roadmap/images/{uuid4()}")).status_code == 404
    assert await images_of(client, bug) == []
    assert not any(path.suffix != ".part" for path in files_dir.iterdir())

    monkeypatch.setattr("services.roadmap.service.MAX_IMAGES_PER_TASK", 1)
    assert (await attach(client, bug)).status_code == 201
    assert (await attach(client, bug)).status_code == 409
    assert len(list(files_dir.iterdir())) == 1


async def new_project(client, name: str = "Сайт") -> str:
    """
    Создать проект и вернуть его id
    """
    response = await client.post("/roadmap/projects", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def new_area(client, project: str, title: str) -> str:
    """
    Добавить часть проекта и вернуть её ключ
    """
    response = await client.post(f"/roadmap/projects/{project}/areas", json={"title": title})
    assert response.status_code == 201, response.text
    return response.json()["id"].replace("-", "")


async def board(client, project: str) -> dict:
    """
    Части и записи проекта
    """
    response = await client.get(f"/roadmap/projects/{project}")
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.anyio
async def test_project_keeps_own_plans_apart_from_octopus(client):
    """
    Записи проекта не видны в командном центре и других проектах, порядок у каждого свой
    """
    site, game = await new_project(client), await new_project(client, "  Игра ")
    design = await new_area(client, site, "Дизайн")
    await add(client, "general", "План осьминога")
    await add(client, "general", "План сайта", project_id=site)
    await add(client, "general", "Первым в сайте", project_id=site, position=0)
    bug = await add(client, design, "Съехала кнопка", project_id=site, kind="bug")
    await client.patch(f"/roadmap/tasks/{bug}", json={"done": True})

    assert await texts(client, "general") == ["План осьминога"]
    found = await board(client, site)
    assert found["name"] == "Сайт"
    assert [area["title"] for area in found["areas"]] == ["Общее", "Дизайн"]
    assert [task["text"] for task in found["tasks"]] == [
        "Первым в сайте",
        "План сайта",
        "Съехала кнопка",
    ]
    assert (await board(client, game))["tasks"] == []

    projects = (await client.get("/roadmap/projects")).json()["projects"]
    assert [project["name"] for project in projects] == ["Сайт", "Игра"]
    assert [[area["title"] for area in project["areas"]] for project in projects] == [
        ["Общее", "Дизайн"],
        ["Общее"],
    ]
    assert projects[0]["plans"] == {"done": 0, "total": 2}
    assert projects[0]["bugs"] == {"done": 1, "total": 1}
    assert projects[1]["plans"] == {"done": 0, "total": 0}

    markdown = (await client.get(f"/roadmap/projects/{site}/export")).json()["markdown"]
    assert markdown.startswith("# Сайт\n") and "### Дизайн\n\n- [x] Съехала кнопка" in markdown
    assert "осьминога" not in markdown


@pytest.mark.anyio
async def test_task_moves_only_between_areas_of_its_project(client):
    """
    Запись проекта переходит в его часть, но не в сервис «Осьминога» и не в чужую часть
    """
    site, game = await new_project(client), await new_project(client, "Игра")
    design = await new_area(client, site, "Дизайн")
    levels = await new_area(client, game, "Уровни")
    task = await add(client, "general", "Макет", project_id=site)
    own = await add(client, "notes", "План осьминога")

    async def move(task_id: str, area: str) -> int:
        """
        Перенести запись и вернуть код ответа
        """
        return (await client.patch(f"/roadmap/tasks/{task_id}", json={"area": area})).status_code

    assert await move(task, design) == 200
    assert [await move(task, area) for area in ("notes", levels)] == [422, 422]
    assert [await move(own, area) for area in (design, "nowhere")] == [422, 422]
    assert (await board(client, site))["tasks"][0]["area"] == design

    body = {"area": "general", "text": "x", "project_id": str(uuid4())}
    assert (await client.post("/roadmap/tasks", json=body)).status_code == 404
    body = {"area": "notes", "text": "x", "project_id": site}
    assert (await client.post("/roadmap/tasks", json=body)).status_code == 422


@pytest.mark.anyio
async def test_deleting_area_moves_its_tasks_to_general(client):
    """
    Записи удалённой части встают в конец «Общего» в прежнем порядке
    """
    site = await new_project(client)
    design = await new_area(client, site, "Дизайн")
    await add(client, "general", "Общий", project_id=site)
    await add(client, design, "Макет", project_id=site)
    await add(client, design, "Шрифты", project_id=site)

    path = f"/roadmap/projects/{site}/areas/{design}"
    assert (await client.patch(path, json={"title": "Графика"})).status_code == 200
    assert (await board(client, site))["areas"][1]["title"] == "Графика"
    game = await new_project(client, "Игра")
    foreign = f"/roadmap/projects/{game}/areas/{design}"
    assert (await client.delete(foreign)).status_code == 404

    assert (await client.delete(path)).status_code == 200
    found = await board(client, site)
    assert [area["area"] for area in found["areas"]] == ["general"]
    assert [task["text"] for task in found["tasks"]] == ["Общий", "Макет", "Шрифты"]
    assert {task["area"] for task in found["tasks"]} == {"general"}
    assert (await client.delete(path)).status_code == 404


@pytest.mark.anyio
async def test_deleting_project_drops_tasks_and_files_but_keeps_octopus(client, files_dir):
    """
    Вместе с проектом пропадают его записи и скриншоты, командный центр не меняется
    """
    site = await new_project(client)
    own = await add(client, "notes", "Баг осьминога", kind="bug")
    bug = await add(client, "general", "Баг сайта", kind="bug", project_id=site)
    kept = (await attach(client, own)).json()["id"]
    dropped = (await attach(client, bug)).json()["id"]
    assert (await board(client, site))["tasks"][0]["images"] == [dropped]

    renamed = await client.patch(f"/roadmap/projects/{site}", json={"name": "Лендинг"})
    assert renamed.status_code == 200
    assert (await board(client, site))["name"] == "Лендинг"
    assert (await client.delete(f"/roadmap/projects/{site}")).status_code == 200
    assert [path.name for path in files_dir.iterdir()] == [kept]
    assert await texts(client, "notes", "bug") == ["Баг осьминога"]
    for method, path in (
        ("GET", ""),
        ("GET", "/export"),
        ("DELETE", ""),
    ):
        response = await client.request(method, f"/roadmap/projects/{site}{path}")
        assert response.status_code == 404
    missing = await client.post(f"/roadmap/projects/{site}/areas", json={"title": "x"})
    assert missing.status_code == 404
    assert (await client.post("/roadmap/projects", json={"name": "  "})).status_code == 422


async def wait_blocked(request: asyncio.Task) -> None:
    """
    Дождаться, пока запрос упрётся в чужую блокировку строки
    """
    engine = create_engine(database_url(), isolation_level="AUTOCOMMIT")
    blocked = text("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'")
    try:
        with engine.connect() as connection:
            async with asyncio.timeout(10):
                while not connection.scalar(blocked):
                    assert not request.done(), "Запрос не ждал чужую транзакцию"
                    await asyncio.sleep(0.02)
    finally:
        engine.dispose()


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("change", "body"),
    [
        ("text = 'Чужая правка'", {"text": "Исходный"}),
        ("area = 'tracker'", {"area": "notes"}),
        ("done = true", {"done": False}),
    ],
)
async def test_concurrent_edit_is_not_lost(client, change, body):
    """
    Правка, дождавшаяся чужой транзакции, сохраняется, даже если равна прежнему значению
    """
    task = await add(client, "notes", "Исходный")
    engine = create_engine(database_url())
    try:
        with engine.begin() as other:
            other.execute(text(f"UPDATE roadmap.tasks SET {change} WHERE id = '{task}'"))
            request = asyncio.create_task(client.patch(f"/roadmap/tasks/{task}", json=body))
            await wait_blocked(request)
    finally:
        engine.dispose()
    assert (await request).status_code == 200
    saved = (await client.get(f"/roadmap/tasks/{task}")).json()
    assert {name: saved[name] for name in body} == body


@pytest.mark.anyio
async def test_project_deletion_drops_screenshot_added_meanwhile(client, files_dir):
    """
    Файл скриншота, который добавляли во время удаления проекта, на диске не остаётся
    """
    site = await new_project(client)
    bug = await add(client, "general", "Баг", kind="bug", project_id=site)
    await attach(client, bug)
    late = str(uuid4())
    (files_dir / late).write_bytes(PNG)
    engine = create_engine(database_url())
    try:
        with engine.begin() as other:
            other.execute(text(f"SELECT 1 FROM roadmap.tasks WHERE id = '{bug}' FOR UPDATE"))
            other.execute(
                text(
                    "INSERT INTO roadmap.task_images (id, task_id, content_type, size, position)"
                    f" VALUES ('{late}', '{bug}', 'image/png', 1, 1)"
                )
            )
            request = asyncio.create_task(client.delete(f"/roadmap/projects/{site}"))
            await wait_blocked(request)
    finally:
        engine.dispose()
    assert (await request).status_code == 200
    assert list(files_dir.iterdir()) == []


@pytest.mark.anyio
async def test_reads_one_task_of_octopus_or_project(client):
    """
    Одна запись читается по id независимо от проекта; без записи — 404
    """
    site = await new_project(client)
    design = await new_area(client, site, "Дизайн")
    task = await add(client, design, "Макет", project_id=site)
    image = (await attach(client, task)).json()["id"]
    found = (await client.get(f"/roadmap/tasks/{task}")).json()
    assert (found["text"], found["area"], found["images"]) == ("Макет", design, [image])
    assert (await client.get(f"/roadmap/tasks/{uuid4()}")).status_code == 404


@pytest.mark.anyio
async def test_open_plans_lists_undone_plans_of_projects(client):
    """
    Для плана дня отдаются только несделанные пункты планов проектов, без багов и «Осьминога»
    """
    site = await new_project(client)
    design = await new_area(client, site, "Дизайн")
    await add(client, design, "Макет", project_id=site)
    await add(client, "general", "Домен", project_id=site)
    done = await add(client, "general", "Готово", project_id=site)
    await client.patch(f"/roadmap/tasks/{done}", json={"done": True})
    await add(client, "general", "Баг", project_id=site, kind="bug")
    await add(client, "notes", "План осьминога")

    plans = (await client.get("/roadmap/open-plans")).json()["plans"]
    assert [(plan["project"], plan["area"], plan["text"]) for plan in plans] == [
        ("Сайт", "Общее", "Домен"),
        ("Сайт", "Дизайн", "Макет"),
    ]
    assert {plan["project_id"] for plan in plans} == {site}
