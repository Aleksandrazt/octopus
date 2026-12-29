"""
Интеграционные проверки Development на PostgreSQL
"""

from os import environ
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from services.common.db.config import database_url
from services.common.schemas.page import PageKey
from services.common.schemas.sorting import SortSpec
from services.development.db.engine import create_development_engine
from services.development.db.repository import ProjectRepository
from services.development.main import app
from services.development.schema.project import (
    CreateProject,
    ProjectFilter,
    ProjectSortField,
    UpdateProject,
)

pytestmark = pytest.mark.anyio


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить отдельную тестовую базу и проверить миграцию Alembic
    """
    if environ.get("OCTOPUS_TEST_POSTGRES") != "1":
        pytest.skip("Для теста PostgreSQL задай OCTOPUS_TEST_POSTGRES=1 и DB_*")
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            if not inspect(connection).has_schema("development"):
                connection.execute(text("CREATE SCHEMA development"))
        config = Config(
            str(Path(__file__).resolve().parents[1] / "services/development/alembic.ini")
        )
        command.upgrade(config, "head")
        command.upgrade(config, "head")
        command.check(config)
    finally:
        engine.dispose()


async def test_project_api_crud_and_restart(migrated_postgres):
    """
    Сохранить проект, перезапустить приложение и проверить HTTP-контракт
    """
    project_id = None
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        try:
            async with app.router.lifespan_context(app):
                response = await client.post(
                    "/projects", json={"name": "API test", "local_path": "/work"}
                )
                assert response.status_code == 201
                project_id = response.json()["id"]
            async with app.router.lifespan_context(app):
                url = f"/projects/{project_id}"
                first = await client.get(url)
                assert first.status_code == 200
                assert first.json()["default_branch"] == "main"
                updated = await client.patch(
                    url, json={"default_branch": "release/stable", "description": "updated"}
                )
                assert updated.status_code == 200 and updated.json()["status"] == "ok"
                assert (await client.patch(url, json={"description": None})).status_code == 200
                actual = (await client.get(url)).json()
                assert actual["name"] == "API test"
                assert (
                    actual["description"] is None and actual["default_branch"] == "release/stable"
                )
                assert (await client.patch(url, json={"local_path": None})).status_code == 422
                assert (
                    await client.patch(f"/projects/{uuid4()}", json={"name": "missing"})
                ).status_code == 404
                deleted = await client.post(
                    "/projects/bulk-delete", json=[project_id, project_id, str(uuid4())]
                )
                assert deleted.status_code == 200
                assert deleted.json() == {"deleted": 1}
                assert (await client.get(url)).status_code == 404
        finally:
            if project_id is not None:
                async with app.router.lifespan_context(app):
                    await client.post("/projects/bulk-delete", json=[project_id])


@pytest.mark.parametrize(
    ("sort_by", "direction"),
    [
        ("name", "asc"),
        ("name", "desc"),
        ("created_at", "asc"),
        ("created_at", "desc"),
        (None, "asc"),
    ],
)
async def test_project_api_keyset(migrated_postgres, sort_by, direction):
    """
    Проверить фильтры, стабильный порядок и курсор после удаления строки
    """
    created = []
    branch = f"test/{uuid4()}"
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        try:
            for name in ("B", "A", "A"):
                response = await client.post(
                    "/projects",
                    json={"name": name, "local_path": "/work", "default_branch": branch},
                )
                assert response.status_code == 201
                created.append((await client.get(f"/projects/{response.json()['id']}")).json())
            params = {"limit": 1, "default_branch": branch, "direction": direction}
            if sort_by is not None:
                params["sort_by"] = sort_by
            key = "id_" if sort_by is None else sort_by
            expected = sorted(
                created, key=lambda item: (item[key], item["id_"]), reverse=direction == "desc"
            )
            response = await client.get("/projects", params=params)
            assert response.status_code == 200
            page = response.json()
            assert page["items"] == expected[:1]
            assert page["next_cursor"]
            assert (
                await client.post("/projects/bulk-delete", json=[expected[0]["id_"]])
            ).status_code == 200
            for expected_item in expected[1:]:
                page_response = await client.get(
                    "/projects", params={**params, "cursor": page["next_cursor"]}
                )
                assert page_response.status_code == 200
                page = page_response.json()
                assert page["items"] == [expected_item]
            assert page["next_cursor"] is None
            assert (await client.get("/projects", params={"cursor": "broken!"})).status_code == 400
            assert (await client.get("/projects", params={"limit": 101})).status_code == 422
            assert (
                await client.get("/projects", params={"sort_by": "repository"})
            ).status_code == 422
            filtered = await client.get("/projects", params={"name": "A", "default_branch": branch})
            assert all(item["name"] == "A" for item in filtered.json()["items"])
            assert {item["id_"] for item in filtered.json()["items"]} == {
                item["id_"] for item in expected[1:] if item["name"] == "A"
            }
        finally:
            await client.post("/projects/bulk-delete", json=[item["id_"] for item in created])


async def test_repository_rollback_and_tied_keys(migrated_postgres):
    """
    Проверить откат, одинаковое время создания и операции репозитория
    """
    engine = create_development_engine()
    branch = f"test/{uuid4()}"
    name = f"Same name {uuid4()}"
    ids = []
    try:
        with pytest.raises(RuntimeError, match="rollback"):
            async with engine.transaction() as session:
                repository = ProjectRepository(session)
                for _ in range(2):
                    record = CreateProject(name=name, local_path="/work", default_branch=branch)
                    ids.append((await repository.create(record)).id_)
                sort = repository.sort_order(
                    SortSpec[ProjectSortField](field=ProjectSortField.CREATED_AT)
                )
                filters = ProjectFilter(name=name)
                rows = await repository.fetch_page(filters=filters, sort=sort, limit=2)
                assert [row.id_ for row in rows] == sorted(ids)
                assert rows[0].created_at == rows[1].created_at
                key = PageKey(rows[0].id_, rows[0].created_at)
                assert (
                    await repository.fetch_page(after=key, limit=1, filters=filters, sort=sort)
                    == rows[1:]
                )
                assert await repository.update(rows[0].id_, UpdateProject()) is rows[0]
                assert await repository.delete_many([]) == 0
                assert await repository.delete_many([ids[0], ids[0], uuid4()]) == 1
                with pytest.raises(ValueError, match="положительным"):
                    await repository.fetch_page(limit=0)
                with pytest.raises(ValueError, match="значение поля"):
                    await repository.fetch_page(after=PageKey(ids[1]), sort=sort)
                raise RuntimeError("rollback")
        async with engine.transaction() as session:
            assert not await ProjectRepository(session).fetch_page(
                filters=ProjectFilter(default_branch=branch)
            )
    finally:
        await engine.dispose()


async def test_project_bitrix_groups_many_to_many(migrated_postgres):
    """
    Проект хранит набор проектов Битрикс24, список фильтруется по связи, удаление каскадное
    """
    transport = httpx.ASGITransport(app=app)
    created: list[str] = []
    async with (
        httpx.AsyncClient(transport=transport, base_url="http://test") as client,
        app.router.lifespan_context(app),
    ):
        try:
            for name in ("API repo A", "API repo B"):
                response = await client.post("/projects", json={"name": name, "local_path": "/w"})
                created.append(response.json()["id"])
            first, second = created
            groups = [{"id": 7, "name": "Сайт"}, {"id": 9, "name": "Бэкенд"}]
            url = f"/projects/{first}/bitrix-groups"
            before = (await client.get(f"/projects/{first}")).json()["updated_at"]
            assert (await client.put(url, json={"groups": groups})).status_code == 200
            # Связи входят в карточку проекта и меняют время её изменения
            assert (await client.get(f"/projects/{first}")).json()["updated_at"] > before
            assert (await client.put(url, json={"groups": groups})).status_code == 200
            shared = {"groups": [{"id": 7, "name": "Сайт"}]}
            assert (
                await client.put(f"/projects/{second}/bitrix-groups", json=shared)
            ).status_code == 200
            project = (await client.get(f"/projects/{first}")).json()
            assert project["bitrix_groups"] == [
                {"id": 9, "name": "Бэкенд"},
                {"id": 7, "name": "Сайт"},
            ]
            linked = await client.get("/projects", params={"bitrix_group_id": 7, "limit": 100})
            assert {item["id_"] for item in linked.json()["items"]} >= {first, second}
            only_first = await client.get("/projects", params={"bitrix_group_id": 9})
            assert [item["id_"] for item in only_first.json()["items"]] == [first]
            duplicate = {"groups": [{"id": 7}, {"id": 7}]}
            assert (await client.put(url, json=duplicate)).status_code == 422
            missing = await client.put(f"/projects/{uuid4()}/bitrix-groups", json=shared)
            assert missing.status_code == 404
            assert (await client.put(url, json={"groups": []})).status_code == 200
            assert (await client.get(f"/projects/{first}")).json()["bitrix_groups"] == []
        finally:
            await client.post("/projects/bulk-delete", json=created)
        remaining = await client.get("/projects", params={"bitrix_group_id": 7})
        assert not {item["id_"] for item in remaining.json()["items"]} & set(created)


async def test_task_marks_are_idempotent(migrated_postgres):
    """
    Отметка ставится повторно без ошибок, заменяется другой и снимается, даже если её нет
    """
    transport = httpx.ASGITransport(app=app)
    async with (
        httpx.AsyncClient(transport=transport, base_url="http://test") as client,
        app.router.lifespan_context(app),
    ):
        task_id = 900_000 + uuid4().int % 100_000
        url = f"/task-marks/{task_id}"

        async def current_mark() -> list[dict[str, object]]:
            """
            Прочитать отметку проверяемой задачи из полного списка
            """
            items = (await client.get("/task-marks")).json()["items"]
            return [item for item in items if item["task_id"] == task_id]

        try:
            assert (await client.put(url, json={"queue": "next"})).status_code == 200
            first = await current_mark()
            assert [item["queue"] for item in first] == ["next"]
            assert (await client.put(url, json={"queue": "next"})).status_code == 200
            # Повтор той же отметки не меняет время изменения
            assert await current_mark() == first
            assert (await client.put(url, json={"queue": "now"})).status_code == 200
            assert [item["queue"] for item in await current_mark()] == ["now"]
            assert (await client.put(url, json={"queue": "later"})).status_code == 422
            for invalid in (0, 2**31):
                response = await client.put(f"/task-marks/{invalid}", json={"queue": "now"})
                assert response.status_code == 422
        finally:
            assert (await client.delete(url)).status_code == 200
        assert (await client.delete(url)).status_code == 200
        assert await current_mark() == []


async def test_task_days_are_idempotent(migrated_postgres):
    """
    Задача ставится на день, переносится на другой и убирается, даже если её нет в раскладке
    """
    transport = httpx.ASGITransport(app=app)
    async with (
        httpx.AsyncClient(transport=transport, base_url="http://test") as client,
        app.router.lifespan_context(app),
    ):
        task_id = 900_000 + uuid4().int % 100_000
        url = f"/task-days/{task_id}"

        async def current_day() -> list[dict[str, object]]:
            """
            Прочитать запись проверяемой задачи из полной раскладки
            """
            items = (await client.get("/task-days")).json()["items"]
            return [item for item in items if item["task_id"] == task_id]

        try:
            assert (await client.put(url, json={"day": "2026-12-16"})).status_code == 200
            first = await current_day()
            assert [item["day"] for item in first] == ["2026-12-16"]
            assert (await client.put(url, json={"day": "2026-12-16"})).status_code == 200
            # Повтор того же дня не меняет время изменения
            assert await current_day() == first
            assert (await client.put(url, json={"day": "2026-12-18"})).status_code == 200
            assert [item["day"] for item in await current_day()] == ["2026-12-18"]
            assert (await client.put(url, json={"day": "2026-02-30"})).status_code == 422
        finally:
            assert (await client.delete(url)).status_code == 200
        assert (await client.delete(url)).status_code == 200
        assert await current_day() == []
