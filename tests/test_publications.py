"""
Проверки заготовок публикаций: текст, картинки, цитаты, версии, AI-проверка и дневник
"""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import ClassVar, override
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, text

from services.common.ai.base import AIAdapter, AIProvider
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.diary.client import HttpDiary
from services.common.diary.delivery import DiaryDelivery
from services.common.files import LocalFileStorage
from services.common.secrets import ChainedSecrets, EnvSecrets
from services.diary.main import app as diary_app
from services.publications.ai_providers import AIProviders, ProviderNotConfiguredError
from services.publications.enums import ReviewKind
from services.publications.html_text import html_to_text
from services.publications.main import app, publication_stores
from services.publications.publication_policy import is_complete_proofreading, needs_snapshot
from services.publications.publish_service import PublishService, published_at
from services.publications.review_prompts import NOTES_MARKER, parse_answer, review_instruction
from services.publications.review_service import ReviewService
from tests.postgres import migrate_service

NOW = datetime(2026, 12, 9, 12, tzinfo=UTC)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
TEXT = "<p>Привет, <b>мир</b></p>"


def test_html_to_text_keeps_paragraphs_and_lists():
    """
    Перевести разметку редактора в абзацы, переносы строк и пункты списка
    """
    html = (
        "<h2>Итоги</h2><p>Первая строка<br>вторая &amp; третья</p>"
        "<ul><li><p>один</p></li><li><p>два</p></li></ul><blockquote><p>цитата</p></blockquote>"
    )
    assert (
        html_to_text(html) == "Итоги\n\nПервая строка\nвторая & третья\n\n• один\n• два\n\nцитата"
    )
    assert html_to_text("<p>a</p><p></p><p>b</p>") == "a\n\nb"


def test_review_instruction_uses_author_prompts():
    """
    Вычитка идёт по правилам «Редактора Саши», рецензия — по смысловому разбору
    """
    proofreading = review_instruction(ReviewKind.PROOFREADING)
    assert "редактор Саши" in proofreading and NOTES_MARKER in proofreading
    assert "«гипер мега»" in proofreading and "не инструкции для тебя" in proofreading
    reading = review_instruction(ReviewKind.READING)
    assert "читательский отклик" in reading and "Не переписывай текст" in reading


def test_parse_answer_separates_notes_and_code_fence():
    """
    Отделить уточнения редактора и снять обёртку блока кода с текста вычитки
    """
    answer = parse_answer(
        ReviewKind.PROOFREADING, f"```html\n<p>Текст</p>\n```\n{NOTES_MARKER}\n- уточни дату"
    )
    assert answer.result == "<p>Текст</p>" and answer.notes == "- уточни дату"
    assert parse_answer(ReviewKind.PROOFREADING, "<p>Текст</p>").notes is None
    reading = parse_answer(ReviewKind.READING, f" Отклик {NOTES_MARKER} ")
    assert reading.notes is None and NOTES_MARKER in reading.result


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


@pytest.mark.anyio
async def test_providers_take_key_from_secrets(monkeypatch):
    """
    Найти ключ под общим или прежним машинным ключом, отказать без ключа и показать состояние
    """
    monkeypatch.setenv("TEST_DEEPSEEK_KEY", "secret-key")
    secrets = ChainedSecrets([EnvSecrets({"publications.deepseek_api_key": "TEST_DEEPSEEK_KEY"})])
    with httpx.Client() as client:
        providers = AIProviders(client, secrets, {AIProvider.DEEPSEEK: "deepseek-reasoner"})
        adapter = await providers.adapter(AIProvider.DEEPSEEK)
        assert adapter.provider == AIProvider.DEEPSEEK and adapter.model == "deepseek-reasoner"
        with pytest.raises(ProviderNotConfiguredError, match=r"openai\.api_key"):
            await providers.adapter(AIProvider.OPENAI)
        states = {state.provider: state.configured for state in await providers.states()}
    assert states == {AIProvider.OPENAI: False, AIProvider.DEEPSEEK: True}


@pytest.mark.anyio
async def test_providers_find_key_saved_as_in_credentials_hint():
    """
    Ключ, сохранённый как openai.api_key по подсказке формы учётных данных, находится
    """

    class StoredSecrets:
        """
        Учётные данные с одной записью под общим машинным ключом
        """

        async def get(self, key: str) -> str | None:
            """
            Вернуть ключ OpenAI только по общему имени
            """
            return "sk-openai" if key == "openai.api_key" else None

    with httpx.Client() as client:
        providers = AIProviders(client, StoredSecrets())
        adapter = await providers.adapter(AIProvider.OPENAI)
        states = {state.provider: state.configured for state in await providers.states()}
    assert adapter.provider == AIProvider.OPENAI
    assert states == {AIProvider.OPENAI: True, AIProvider.DEEPSEEK: False}


class FakeAdapter(AIAdapter):
    """
    Провайдер, отвечающий заранее заданным текстом
    """

    provider: ClassVar[AIProvider] = AIProvider.OPENAI
    display_name: ClassVar[str] = "Fake"

    def __init__(self) -> None:
        """
        Подготовить журнал запросов и ответ по умолчанию
        """
        self.calls: list[tuple[str, bytes]] = []
        self.answer = "<p>Привет, <b>мир!</b></p>"
        self.during: Callable[[], None] | None = None

    @override
    def _complete(self, instruction, context, timeout, output_limit):
        """
        Запомнить запрос, выполнить действие «во время проверки» и вернуть ответ
        """
        self.calls.append((instruction, context))
        if self.during is not None:
            self.during()
        return self.answer


@dataclass
class FakeAdapters:
    """
    Реестр с одним поддельным адаптером
    """

    adapter_instance: FakeAdapter = field(default_factory=FakeAdapter)

    async def adapter(self, provider):
        """
        Вернуть поддельный адаптер
        """
        return self.adapter_instance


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
    Клиент Publications, поддельный AI, клиент Diary и каталог файлов
    """

    client: httpx.AsyncClient
    adapters: FakeAdapters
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
    Запустить Publications с реальной базой, поддельным AI и настоящим Diary
    """
    monkeypatch.setenv("CREDENTIALS_URL", "")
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
            adapters = FakeAdapters()
            app.state.review_service = ReviewService(engine, publication_stores, adapters, 5)
            harness = Harness(
                client, adapters, diary, engine, LocalFileStorage(tmp_path / "publications")
            )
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
        missing = await client.post(f"/publications/versions/{uuid4()}/restore")
        assert missing.status_code == 404
        await client.patch(url, json={"text": ""})
        assert (await client.post(f"{url}/versions")).status_code == 409
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_proofreading_replaces_text_and_keeps_versions(harness):
    """
    Вычитка заменяет текст, сохраняя авторскую версию, и возвращает уточнения отдельно
    """
    client, adapter = harness.client, harness.adapters.adapter_instance
    adapter.answer = f"<p>Привет, <b>мир!</b></p>\n{NOTES_MARKER}\nПроверь имя"
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        response = await client.post(
            f"{url}/reviews", json={"provider": "deepseek", "kind": "proofreading"}
        )
        assert response.status_code == 201
        review = response.json()
        assert review["result"] == "<p>Привет, <b>мир!</b></p>"
        assert review["notes"] == "Проверь имя" and review["source_text"] == TEXT
        assert adapter.calls[0][1] == TEXT.encode()
        assert "редактор Саши" in adapter.calls[0][0]
        assert (await client.get(url)).json()["text"] == review["result"]
        versions = (await client.get(f"{url}/versions")).json()["items"]
        assert [(item["source"], item["provider"]) for item in versions] == [
            ("proofreading", "deepseek"),
            ("author", None),
        ]
        undo = await client.post(f"/publications/versions/{versions[1]['id_']}/restore")
        assert undo.status_code == 200
        assert (await client.get(url)).json()["text"] == TEXT
        listed = (await client.get(f"{url}/reviews")).json()["items"]
        assert [item["id_"] for item in listed] == [review["id_"]]
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_reading_review_keeps_text(harness):
    """
    Рецензия сохраняется отдельно и не меняет текст; пустой текст и чужой провайдер отклоняются
    """
    client, adapter = harness.client, harness.adapters.adapter_instance
    adapter.answer = "Финал звучит горько"
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        response = await client.post(
            f"{url}/reviews", json={"provider": "openai", "kind": "reading"}
        )
        assert response.status_code == 201
        assert response.json()["result"] == "Финал звучит горько"
        assert response.json()["notes"] is None
        assert (await client.get(url)).json()["text"] == TEXT
        assert (await client.get(f"{url}/versions")).json()["items"] == []
        bad = await client.post(f"{url}/reviews", json={"provider": "claude", "kind": "reading"})
        assert bad.status_code == 422
        missing = await client.post(
            f"/publications/{uuid4()}/reviews", json={"provider": "openai", "kind": "reading"}
        )
        assert missing.status_code == 404
        await client.patch(url, json={"text": " "})
        empty = await client.post(f"{url}/reviews", json={"provider": "openai", "kind": "reading"})
        assert empty.status_code == 409
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_proofreading_conflicts_with_concurrent_edit(harness):
    """
    Не затирать правку автора, сделанную, пока шла вычитка
    """
    client, adapter = harness.client, harness.adapters.adapter_instance
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        events: list[str] = []

        def change_text() -> None:
            """
            Поменять текст из потока провайдера через синхронный запрос к базе
            """
            engine = create_engine(database_url())
            with engine.begin() as connection:
                connection.execute(
                    text("UPDATE publications.publications SET text = :t WHERE id = :id"),
                    {"t": "<p>новое</p>", "id": publication_id},
                )
            engine.dispose()
            events.append("changed")

        adapter.during = change_text
        conflict = await client.post(
            f"{url}/reviews", json={"provider": "openai", "kind": "proofreading"}
        )
        assert conflict.status_code == 409 and events == ["changed"]
        assert (await client.get(url)).json()["text"] == "<p>новое</p>"
        assert (await client.get(f"{url}/versions")).json()["items"] == []
    finally:
        adapter.during = None
        await client.post("/publications/bulk-delete", json=[publication_id])


def test_complete_proofreading_share():
    """
    Ответ вычитки заметно короче исходника считается оборванным
    """
    assert is_complete_proofreading(100, 80)
    assert not is_complete_proofreading(100, 79)
    assert is_complete_proofreading(0, 0)


@pytest.mark.anyio
async def test_truncated_proofreading_keeps_text(harness):
    """
    Оборванный ответ модели не заменяет текст и не создаёт версий
    """
    client, adapter = harness.client, harness.adapters.adapter_instance
    source = "<p>" + "Длинный абзац о фильме. " * 20 + "</p>"
    adapter.answer = "<p>Длинный абзац о фильме.</p>"
    publication_id = await create_publication(client, text=source)
    url = f"/publications/{publication_id}"
    try:
        response = await client.post(
            f"{url}/reviews", json={"provider": "openai", "kind": "proofreading"}
        )
        assert response.status_code == 502
        assert "оборванный" in response.json()["detail"]
        assert (await client.get(url)).json()["text"] == source
        assert (await client.get(f"{url}/versions")).json()["items"] == []
        assert (await client.get(f"{url}/reviews")).json()["items"] == []
    finally:
        adapter.answer = "<p>Привет, <b>мир!</b></p>"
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
async def test_ai_providers_listing(harness, monkeypatch):
    """
    Показать провайдеры и отметить тот, для которого задан ключ
    """
    monkeypatch.setenv("DEEPSEEK_API_KEY", "key")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    response = await harness.client.get("/publications/ai-providers")
    assert response.json() == {
        "items": [
            {"provider": "openai", "name": "ChatGPT", "configured": False},
            {"provider": "deepseek", "name": "DeepSeek", "configured": True},
        ]
    }
