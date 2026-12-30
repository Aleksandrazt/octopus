"""
Проверки заготовок публикаций: текст, картинки, цитаты, версии и дневник
"""

import asyncio
from dataclasses import dataclass
from datetime import UTC, date, datetime
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, text

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.diary.client import HttpDiary
from services.common.diary.delivery import DiaryDelivery
from services.common.files import LocalFileStorage
from services.diary.main import app as diary_app
from services.publications.main import app, publication_stores
from services.publications.publication_policy import needs_snapshot
from services.publications.publish_service import PublishService, published_at
from tests.postgres import migrate_service

NOW = datetime(2026, 12, 9, 12, tzinfo=UTC)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
TEXT = "<p>Привет, <b>мир</b></p>"


@dataclass
class Saved:
    """
    Текст сохранённой версии
    """

    text: str


def test_snapshot_only_for_new_text():
    """
    Не сохранять версией пустой текст и текст, совпадающий с последней версией
    """
    assert needs_snapshot("a", None)
    assert not needs_snapshot("  ", None)
    assert not needs_snapshot("a", Saved("a"))
    assert needs_snapshot("b", Saved("a"))


def test_published_at_keeps_chosen_date():
    """
    Выбранная дата хранится полуднем UTC, без даты берётся текущий момент
    """
    assert published_at(None, NOW) == NOW
    assert published_at(date(2026, 1, 2), NOW) == datetime(2026, 1, 2, 12, tzinfo=UTC)


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схемы Publications и Diary в тестовой базе
    """
    migrate_service("publications", "publications")
    migrate_service("diary", "diary")


@dataclass
class Harness:
    """
    Клиент Publications, клиент Diary и каталог файлов
    """

    client: httpx.AsyncClient
    diary: httpx.AsyncClient
    engine: DatabaseEngine
    files: LocalFileStorage

    def use_diary(self, http: httpx.AsyncClient | None) -> None:
        """
        Подключить публикации к дневнику через указанный клиент или отключить дневник
        """
        delivery = DiaryDelivery(HttpDiary(http, "http://diary"), self.files) if http else None
        app.state.publish_service = PublishService(
            self.engine, publication_stores, delivery, now=lambda: NOW
        )


@pytest.fixture
async def harness(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить Publications с реальной базой и настоящим Diary
    """
    monkeypatch.delenv("DIARY_URL", raising=False)
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "diary"))
    async with diary_app.router.lifespan_context(diary_app):
        monkeypatch.setenv("FILES_DIR", str(tmp_path / "publications"))
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client,
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=diary_app), base_url="http://diary"
            ) as diary,
        ):
            engine = DatabaseEngine(database_url())
            harness = Harness(client, diary, engine, LocalFileStorage(tmp_path / "publications"))
            harness.use_diary(diary)
            try:
                yield harness
            finally:
                await engine.dispose()


async def create_publication(client: httpx.AsyncClient, text: str = TEXT, **fields) -> str:
    """
    Создать заготовку и вернуть её UUID
    """
    response = await client.post("/publications", json={"text": text, "title": "Тест", **fields})
    assert response.status_code == 201
    return response.json()["id"]


@pytest.mark.anyio
async def test_publication_crud_and_idempotent_source(harness):
    """
    Создать пустую заготовку, найти по стадии, сменить стадию и не дублировать источник
    """
    client = harness.client
    empty = (await client.post("/publications", json={})).json()["id"]
    source_key = f"tracker:{uuid4()}"
    first = await create_publication(client, source_key=source_key)
    try:
        assert (await client.get(f"/publications/{empty}")).json()["text"] == ""
        again = await create_publication(client, text="другой", source_key=source_key)
        assert again == first
        changed = await client.patch(
            f"/publications/{first}",
            json={"status": "in_progress", "post_url": "https://t.me/channel/7"},
        )
        assert changed.status_code == 200
        state = (await client.get(f"/publications/{first}")).json()
        assert state["status"] == "in_progress" and state["post_url"] == "https://t.me/channel/7"
        assert state["source_key"] == source_key and state["quotes"] == []
        listed = await client.get("/publications", params={"status": "in_progress", "limit": 100})
        ids = {item["id_"] for item in listed.json()["items"]}
        assert first in ids and empty not in ids

        published = await client.patch(f"/publications/{first}", json={"status": "published"})
        assert published.status_code == 422
        bad_url = await client.patch(f"/publications/{first}", json={"post_url": "ftp://x"})
        assert bad_url.status_code == 422
        assert (await client.patch(f"/publications/{uuid4()}", json={})).status_code == 404
        existing = await client.post("/publications/existing", json=[first, str(uuid4())])
        assert existing.json() == [first]
    finally:
        await client.post("/publications/bulk-delete", json=[first, empty])


@pytest.fixture
async def offline_client(monkeypatch):
    """
    Клиент Publications без базы: запросы с неверным вводом до сервиса не доходят
    """
    monkeypatch.setattr(app.state, "publication_service", object(), raising=False)
    monkeypatch.setattr(app.state, "publish_service", object(), raising=False)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client


@pytest.mark.anyio
async def test_malformed_id_answers_not_found(offline_client):
    """
    Адрес вроде /publications/notes — та же отсутствующая запись: 404 с понятной причиной
    """
    client = offline_client
    read = await client.get("/publications/notes")
    assert read.status_code == 404
    assert read.json() == {"detail": "Публикация не найдена"}
    versions = await client.get("/publications/notes/versions")
    assert versions.json() == {"detail": "Публикация не найдена"}
    quote = await client.patch("/publications/quotes/x", json={"text": "цитата"})
    assert quote.status_code == 404 and quote.json() == {"detail": "Цитата не найдена"}
    restore = await client.post("/publications/versions/x/restore")
    assert restore.json() == {"detail": "Версия не найдена"}
    bad_body = await client.patch(f"/publications/{uuid4()}", json={"kind": None})
    assert bad_body.status_code == 422


@pytest.mark.anyio
async def test_plan_is_kept_apart_from_text(harness):
    """
    Хранить план поста отдельно от текста, отмечать упомянутое и проверять пункты
    """
    client = harness.client
    publication_id = await create_publication(
        client, plan=[{"text": " Год: 1979 "}, {"text": "Зона", "done": True}]
    )
    url = f"/publications/{publication_id}"
    try:
        state = (await client.get(url)).json()
        assert state["text"] == TEXT
        assert state["plan"] == [
            {"text": "Год: 1979", "done": False},
            {"text": "Зона", "done": True},
        ]
        plan = [{"text": "Зона", "done": True}, {"text": "Год: 1979", "done": True}]
        assert (await client.patch(url, json={"plan": plan})).status_code == 200
        state = (await client.get(url)).json()
        assert state["plan"] == plan and state["text"] == TEXT
        assert (await client.patch(url, json={"text": "<p>Новый</p>"})).status_code == 200
        assert (await client.get(url)).json()["plan"] == plan
        assert (await client.patch(url, json={"plan": [{"text": "  "}]})).status_code == 422
        too_long = [{"text": str(index)} for index in range(201)]
        assert (await client.patch(url, json={"plan": too_long})).status_code == 422
        empty = (await client.post("/publications", json={})).json()["id"]
        assert (await client.get(f"/publications/{empty}")).json()["plan"] == []
        await client.post("/publications/bulk-delete", json=[empty])
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_plan_points_are_appended_without_losing_parallel_ones(harness):
    """
    Пункты из бота дописываются в конец плана и не затирают друг друга
    """
    client = harness.client
    publication_id = await create_publication(client, plan=[{"text": "Год", "done": True}])
    url = f"/publications/{publication_id}"
    try:
        responses = await asyncio.gather(
            *(client.post(f"{url}/plan", json={"text": f" Пункт {index} "}) for index in range(5))
        )
        assert all(response.status_code == 201 for response in responses)
        assert sorted(response.json()["position"] for response in responses) == [1, 2, 3, 4, 5]
        plan = (await client.get(url)).json()["plan"]
        assert plan[0] == {"text": "Год", "done": True}
        assert sorted(point["text"] for point in plan[1:]) == [f"Пункт {i}" for i in range(5)]
        assert all(point["done"] is False for point in plan[1:])

        assert (await client.post(f"{url}/plan", json={"text": "  "})).status_code == 422
        missing = await client.post(f"/publications/{uuid4()}/plan", json={"text": "x"})
        assert missing.status_code == 404

        full = [{"text": str(index)} for index in range(200)]
        assert (await client.patch(url, json={"plan": full})).status_code == 200
        overflow = await client.post(f"{url}/plan", json={"text": "лишний"})
        assert overflow.status_code == 409
        assert len((await client.get(url)).json()["plan"]) == 200
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_posts_and_fiction_are_listed_apart(harness):
    """
    Разделять посты для канала и художественные тексты в списке и менять вид
    """
    client = harness.client
    post = (await client.post("/publications", json={})).json()["id"]
    fiction = (await client.post("/publications", json={"kind": "fiction"})).json()["id"]

    async def listed(kind: str) -> set[str]:
        page = await client.get("/publications", params={"kind": kind, "limit": 100})
        return {item["id_"] for item in page.json()["items"]}

    try:
        assert (await client.get(f"/publications/{post}")).json()["kind"] == "post"
        assert post in await listed("post") and fiction not in await listed("post")
        assert fiction in await listed("fiction") and post not in await listed("fiction")
        moved = await client.patch(f"/publications/{fiction}", json={"kind": "post"})
        assert moved.status_code == 200
        assert fiction in await listed("post")
        bad = await client.patch(f"/publications/{post}", json={"kind": "poem"})
        assert bad.status_code == 422
        assert (await client.patch(f"/publications/{post}", json={"kind": None})).status_code == 422
    finally:
        await client.post("/publications/bulk-delete", json=[post, fiction])


@pytest.mark.anyio
async def test_publications_are_filtered_by_source_and_tag(harness):
    """
    Отбирать публикации по виду источника и тегу, перечислять теги с числом публикаций
    """
    client = harness.client
    tag = f"тег-{uuid4().hex[:8]}"
    tracker = (
        await client.post(
            "/publications", json={"source_key": f"tracker:{uuid4()}", "tags": [f"#{tag}"]}
        )
    ).json()["id"]
    notes = (await client.post("/publications", json={"source_key": f"notes:{uuid4()}"})).json()[
        "id"
    ]
    own = (await client.post("/publications", json={"tags": [tag.upper(), tag]})).json()["id"]
    # Незнакомый источник раскладывается к своим, как в Web UI
    other = (await client.post("/publications", json={"source_key": f"other:{uuid4()}"})).json()[
        "id"
    ]

    async def listed(**params: str) -> set[str]:
        page = await client.get("/publications", params={"limit": 100, **params})
        assert page.status_code == 200
        return {item["id_"] for item in page.json()["items"]} & {tracker, notes, own, other}

    try:
        assert (await client.get(f"/publications/{own}")).json()["tags"] == [tag]
        assert await listed(source="tracker") == {tracker}
        assert await listed(source="notes") == {notes}
        assert await listed(source="none") == {own, other}
        assert await listed(tag=tag) == {tracker, own}
        assert await listed(tag=tag, source="none") == {own}
        usage = {
            item["name"]: item["count"] for item in (await client.get("/publications/tags")).json()
        }
        assert usage[tag] == 2
        before = (await client.get(f"/publications/{tracker}")).json()["updated_at"]
        retagged = await client.patch(f"/publications/{tracker}", json={"tags": ["другое"]})
        assert retagged.status_code == 200
        assert await listed(tag=tag) == {own}
        # Теги раскладывают публикацию, а не правят её: время изменения остаётся прежним
        after = (await client.get(f"/publications/{tracker}")).json()
        assert after["tags"] == ["другое"] and after["updated_at"] == before
        await client.patch(f"/publications/{tracker}", json={"tags": [], "title": "Новое"})
        assert (await client.get(f"/publications/{tracker}")).json()["updated_at"] != before
        assert (await client.get("/publications", params={"source": "museum"})).status_code == 422
    finally:
        await client.post("/publications/bulk-delete", json=[tracker, notes, own, other])


@pytest.mark.anyio
async def test_publications_are_filtered_by_source_type(harness):
    """
    Отбирать публикации по типу источника, менять тип без смены времени изменения
    """
    client = harness.client
    movie_type, book_type = (f"{name}_{uuid4().hex[:8]}" for name in ("movie", "book"))
    movie = await create_publication(
        client, source_key=f"tracker:{uuid4()}", source_type=movie_type
    )
    untyped = await create_publication(client, source_key=f"tracker:{uuid4()}")

    async def listed(source_type: str) -> list[str]:
        page = await client.get("/publications", params={"source_type": source_type})
        assert page.status_code == 200
        return [item["id_"] for item in page.json()["items"]]

    async def share(types: dict[str, str]) -> httpx.Response:
        return await client.post("/publications/source-types", json=types)

    try:
        before = (await client.get(f"/publications/{untyped}")).json()
        assert before["source_type"] is None
        assert await listed(movie_type) == [movie]
        # Удалённая публикация пропускается, повтор ничего не меняет
        types = {movie: movie_type, untyped: book_type, str(uuid4()): book_type}
        assert (await share(types)).json() == {"changed": 1}
        assert (await share(types)).json() == {"changed": 0}
        after = (await client.get(f"/publications/{untyped}")).json()
        assert after["source_type"] == book_type and after["updated_at"] == before["updated_at"]
        assert await listed(book_type) == [untyped]
        known = {
            item["name"]: item["count"]
            for item in (await client.get("/publications/source-types")).json()
        }
        assert known[movie_type] == known[book_type] == 1
        assert (await share({})).json() == {"changed": 0}
        assert (await share({movie: "Не тип"})).status_code == 422
        assert (await share({"не-uuid": "movie"})).status_code == 422
    finally:
        await client.post("/publications/bulk-delete", json=[movie, untyped])


@pytest.mark.anyio
async def test_illustrations_and_quotes(harness, tmp_path):
    """
    Добавить картинки с подписью, не дублировать источник, принять больше альбома; править цитаты
    """
    client = harness.client
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        first = await client.post(
            f"{url}/illustrations",
            files={"file": ("a.png", PNG)},
            data={"caption": "Кадр", "source_key": "tracker-image:1"},
        )
        assert first.status_code == 201
        repeated = await client.post(
            f"{url}/illustrations",
            files={"file": ("a.png", PNG)},
            data={"source_key": "tracker-image:1"},
        )
        assert repeated.json()["id"] == first.json()["id"]
        for _ in range(10):
            await client.post(f"{url}/illustrations", files={"file": ("a.png", PNG)})
        extra = await client.post(f"{url}/illustrations", files={"file": ("a.png", PNG)})
        assert extra.status_code == 201
        illustrations = (await client.get(url)).json()["illustrations"]
        assert len(illustrations) == 12 and illustrations[0]["caption"] == "Кадр"
        moved = await client.patch(
            f"/publications/illustrations/{illustrations[0]['id_']}",
            json={"position": 20, "caption": None},
        )
        assert moved.status_code == 200
        last = (await client.get(url)).json()["illustrations"][-1]
        assert last["id_"] == illustrations[0]["id_"] and last["caption"] is None
        deleted = await client.delete(f"/publications/illustrations/{last['id_']}")
        assert deleted.status_code == 200
        assert (
            await client.delete(f"/publications/illustrations/{last['id_']}")
        ).status_code == 404

        quote = await client.post(
            f"{url}/quotes", json={"text": " Рукописи не горят ", "source": "Булгаков"}
        )
        assert quote.status_code == 201
        second = await client.post(f"{url}/quotes", json={"text": "Вторая"})
        quotes = (await client.get(url)).json()["quotes"]
        assert [(item["text"], item["position"]) for item in quotes] == [
            ("Рукописи не горят", 0),
            ("Вторая", 1),
        ]
        quote_url = f"/publications/quotes/{second.json()['id']}"
        assert (await client.patch(quote_url, json={"source": "Я"})).status_code == 200
        assert (await client.post(f"{url}/quotes", json={"text": " "})).status_code == 422
        assert (await client.delete(quote_url)).status_code == 200
        assert (await client.delete(quote_url)).status_code == 404
        missing = await client.post(f"/publications/{uuid4()}/quotes", json={"text": "x"})
        assert missing.status_code == 404
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])
    assert not any((tmp_path / "publications").iterdir())


@pytest.mark.anyio
async def test_versions_snapshot_and_restore(harness):
    """
    Сохранить версию без дублей, вернуть старую и сохранить текущий текст перед откатом
    """
    client = harness.client
    publication_id = await create_publication(client, text="<p>один</p>")
    url = f"/publications/{publication_id}"
    try:
        saved = await client.post(f"{url}/versions")
        assert saved.status_code == 201
        assert (await client.post(f"{url}/versions")).json() == saved.json()
        await client.patch(url, json={"text": "<p>два</p>"})
        restored = await client.post(f"/publications/versions/{saved.json()['id']}/restore")
        assert restored.status_code == 200
        assert (await client.get(url)).json()["text"] == "<p>один</p>"
        versions = (await client.get(f"{url}/versions")).json()["items"]
        assert [item["text"] for item in versions] == ["<p>два</p>", "<p>один</p>"]
        assert {item["source"] for item in versions} == {"author"}
        assert all("provider" not in item for item in versions)
        missing = await client.post(f"/publications/versions/{uuid4()}/restore")
        assert missing.status_code == 404
        await client.patch(url, json={"text": ""})
        assert (await client.post(f"{url}/versions")).status_code == 409
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_parallel_illustration_transfer_keeps_one_copy(harness):
    """
    Два одновременных переноса одного кадра дают одну иллюстрацию и один UUID
    """
    client = harness.client
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        responses = await asyncio.gather(
            *(
                client.post(
                    f"{url}/illustrations",
                    files={"file": ("a.png", PNG)},
                    data={"source_key": "tracker-image:1"},
                )
                for _ in range(3)
            )
        )
        assert {response.status_code for response in responses} == {201}
        assert len({response.json()["id"] for response in responses}) == 1
        illustrations = (await client.get(url)).json()["illustrations"]
        assert len(illustrations) == 1
        stored = list(harness.files.path("probe").parent.iterdir())
        assert [path.name for path in stored] == [illustrations[0]["id_"]]
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_transferred_quote_keeps_one_copy(harness):
    """
    Цитата с тем же источником не дублируется, без источника — добавляется каждый раз
    """
    client = harness.client
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    body = {"text": "Зона", "source_key": "tracker-quote:1"}
    try:
        responses = await asyncio.gather(
            *(client.post(f"{url}/quotes", json=body) for _ in range(3))
        )
        assert len({response.json()["id"] for response in responses}) == 1
        await client.post(f"{url}/quotes", json={"text": "Своя"})
        quotes = (await client.get(url)).json()["quotes"]
        assert [quote["text"] for quote in quotes] == ["Зона", "Своя"]
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_parallel_diary_writes_create_one_entry(harness):
    """
    Двойное нажатие «в дневник» создаёт одну запись, повторная отметка сохраняет дату
    """
    client, diary = harness.client, harness.diary
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    entry_ids: set[str] = set()
    try:
        published = await client.post(f"{url}/publish", json={"published_on": "2026-12-01"})
        entry_ids.add(published.json()["diary_entry_id"])
        responses = await asyncio.gather(
            *(client.post(f"{url}/diary-entry") for _ in range(3)),
            client.post(f"{url}/publish", json={"post_url": "https://t.me/c/1"}),
        )
        assert [response.status_code for response in responses] == [201, 201, 201, 200]
        entry_ids |= {response.json()["id"] for response in responses[:3]}
        entry_ids.add(responses[3].json()["diary_entry_id"])
        assert len(entry_ids) == 1
        state = (await client.get(url)).json()
        assert state["published_at"].startswith("2026-12-01T12:00:00")
        assert state["post_url"] == "https://t.me/c/1"
        day = await diary.get(
            "/diary/entries", params={"date_from": "2026-12-01", "date_to": "2026-12-01"}
        )
        titles = [entry["title"] for entry in day.json()["items"]]
        assert titles.count("Тест") == 1
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])
        await diary.post("/diary/entries/bulk-delete", json=list(entry_ids))


@pytest.mark.anyio
async def test_id_batches_are_limited(harness):
    """
    Сверка и удаление принимают не больше тысячи UUID за запрос
    """
    ids = [str(uuid4()) for _ in range(1001)]
    for path in ("/publications/existing", "/publications/bulk-delete"):
        assert (await harness.client.post(path, json=ids)).status_code == 422
        assert (await harness.client.post(path, json=ids[:1000])).status_code == 200


@pytest.mark.anyio
async def test_publish_writes_diary_entry_once(harness):
    """
    Отметка «выложено» создаёт запись дневника с текстом, ссылкой и картинками один раз
    """
    client, diary = harness.client, harness.diary
    publication_id = await create_publication(
        client, text="<p>Первый абзац</p><p>Второй <i>абзац</i></p>"
    )
    url = f"/publications/{publication_id}"
    entry_ids: list[str] = []
    try:
        assert (await client.get("/publications/features")).json() == {"diary": True}
        await client.post(
            f"{url}/illustrations", files={"file": ("a.png", PNG)}, data={"caption": "Обложка"}
        )
        early = await client.post(f"{url}/diary-entry")
        assert early.status_code == 409
        published = await client.post(
            f"{url}/publish",
            json={"post_url": "https://t.me/channel/42", "published_on": "2026-12-01"},
        )
        assert published.status_code == 200
        result = published.json()
        assert result["diary_error"] is None and result["diary_entry_id"] is not None
        entry_ids.append(result["diary_entry_id"])
        state = (await client.get(url)).json()
        assert state["status"] == "published" and state["post_url"] == "https://t.me/channel/42"
        assert state["diary_entry_id"] == result["diary_entry_id"]
        assert state["published_at"].startswith("2026-12-01T12:00:00")

        entry = (await diary.get(f"/diary/entries/{entry_ids[0]}")).json()
        assert entry["entry_date"] == "2026-12-01" and entry["title"] == "Тест"
        assert entry["text"] == "Первый абзац\n\nВторой абзац\n\nПост: https://t.me/channel/42"
        assert [photo["caption"] for photo in entry["photos"]] == ["Обложка"]
        again = await client.post(f"{url}/diary-entry")
        assert again.status_code == 201 and again.json()["id"] == entry_ids[0]

        await diary.post("/diary/entries/bulk-delete", json=entry_ids)
        assert (await client.post("/publications/diary-links/sync")).json()["cleared"] >= 1
        assert (await client.get(url)).json()["diary_entry_id"] is None
        renewed = await client.post(f"{url}/diary-entry")
        assert renewed.status_code == 201 and renewed.json()["id"] not in entry_ids
        entry_ids.append(renewed.json()["id"])

        back = await client.patch(url, json={"status": "in_progress"})
        assert back.status_code == 200
        assert (await client.get(url)).json()["diary_entry_id"] == entry_ids[-1]
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])
        await diary.post("/diary/entries/bulk-delete", json=entry_ids)


@pytest.mark.anyio
async def test_publish_survives_unavailable_diary(harness):
    """
    Недоступный дневник не отменяет публикацию; без дневника запись не создаётся
    """
    client, diary = harness.client, harness.diary
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    entry_ids: list[str] = []

    def refuse(request: httpx.Request) -> httpx.Response:
        """
        Отказать в соединении
        """
        raise httpx.ConnectError("нет связи", request=request)

    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as offline:
            harness.use_diary(offline)
            published = await client.post(f"{url}/publish", json={})
            assert published.json() == {"diary_entry_id": None, "diary_error": "Diary недоступен"}
            assert (await client.post(f"{url}/diary-entry")).status_code == 503
        state = (await client.get(url)).json()
        assert state["status"] == "published" and state["post_url"] is None
        assert state["published_at"].startswith("2026-12-09T12:00:00")

        harness.use_diary(diary)
        retried = await client.post(f"{url}/diary-entry")
        assert retried.status_code == 201
        entry_ids.append(retried.json()["id"])

        harness.use_diary(None)
        assert (await client.get("/publications/features")).json() == {"diary": False}
        assert (await client.post(f"{url}/diary-entry")).status_code == 503
        assert (await client.post("/publications/diary-links/sync")).status_code == 503
        republished = await client.post(f"{url}/publish", json={})
        assert republished.json() == {"diary_entry_id": None, "diary_error": None}
        assert (await client.post(f"/publications/{uuid4()}/publish", json={})).status_code == 404
    finally:
        harness.use_diary(diary)
        await client.post("/publications/bulk-delete", json=[publication_id])
        await diary.post("/diary/entries/bulk-delete", json=entry_ids)


@pytest.mark.anyio
async def test_saved_proofreading_versions_stay_readable(harness):
    """
    Версии прежней AI-вычитки читаются и восстанавливаются без поля провайдера
    """
    client = harness.client
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        engine = create_engine(database_url())
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO publications.text_versions"
                    " (publication_id, text, source, provider)"
                    " VALUES (:id, '<p>вычитано</p>', 'proofreading', 'claude')"
                ),
                {"id": publication_id},
            )
        engine.dispose()
        versions = (await client.get(f"{url}/versions")).json()["items"]
        assert [(item["source"], item["text"]) for item in versions] == [
            ("proofreading", "<p>вычитано</p>")
        ]
        assert "provider" not in versions[0]
        restored = await client.post(f"/publications/versions/{versions[0]['id_']}/restore")
        assert restored.status_code == 200
        assert (await client.get(url)).json()["text"] == "<p>вычитано</p>"
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
@pytest.mark.parametrize("method", ["GET", "POST"])
async def test_ai_review_routes_are_removed(harness, method):
    """
    AI-проверка публикаций больше не принимается и не перечисляется
    """
    publication_id = await create_publication(harness.client)
    try:
        response = await harness.client.request(
            method, f"/publications/{publication_id}/reviews", json={}
        )
        assert response.status_code == 404
    finally:
        await harness.client.post("/publications/bulk-delete", json=[publication_id])
