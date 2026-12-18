"""
Проверки схем, правил и API заметок, идей и долгосрочных планов
"""

from collections.abc import Callable
from types import SimpleNamespace
from typing import cast
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.publications.client import HttpPublications
from services.notes.contracts import Notes
from services.notes.db.repository import NoteRepository
from services.notes.enums import GoalStatus, Horizon, NoteKind
from services.notes.goal_policy import with_goal_fields
from services.notes.heading import heading
from services.notes.main import app
from services.notes.models.note import BODY_LENGTH
from services.notes.post_draft import POST_TITLE_LIMIT, draft_plan, draft_text, draft_title
from services.notes.publication_sync import PostDrafter
from services.notes.schema.note import CreateNote, NoteFilter, NoteListQuery, UpdateNote
from services.publications.main import app as publications_app
from services.telegram.contracts import SectionUnavailableError
from services.telegram.notes_client import HttpNotes
from tests.postgres import migrate_service

ITEMS = "/notes/items"


def test_create_normalizes_tags_and_title():
    """
    Обрезать заголовок, привести теги к нижнему регистру без решётки и убрать повторы
    """
    record = CreateNote(title=" Идея ", tags=["#Идеи", "идеи", " Работа "])
    assert record.title == "Идея"
    assert record.tags == ["идеи", "работа"]
    assert record.kind == NoteKind.NOTE and record.goal_status is None


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"body": "   "},
        {"title": " "},
        {"body": "x", "tags": ["#"]},
        {"body": "x", "horizon": "year"},
        {"body": "x", "kind": "idea", "goal_status": "active"},
        {"body": "x", "steps": [" "]},
        {"body": "x" * (BODY_LENGTH + 1)},
    ],
)
def test_create_rejects_invalid_values(payload):
    """
    Отклонить пустую запись, пустой тег, поля плана не у цели, пустой шаг и слишком
    длинный текст
    """
    with pytest.raises(ValidationError):
        CreateNote(**payload)


def test_goal_gets_active_status_by_default():
    """
    Цель без состояния создаётся активной
    """
    record = CreateNote(kind="goal", title="Выучить испанский", horizon="year")
    assert record.goal_status == GoalStatus.ACTIVE and record.horizon == Horizon.YEAR


def test_patch_rejects_null_for_required_fields():
    """
    Не допускать null у вида, текста, тегов и отметок
    """
    for field in ("kind", "body", "tags", "pinned", "archived", "day_plan"):
        with pytest.raises(ValidationError):
            UpdateNote(**{field: None})
    assert UpdateNote(title=None).model_dump(exclude_unset=True) == {"title": None}


@pytest.mark.parametrize(
    ("record", "current", "expected"),
    [
        (
            UpdateNote(kind=NoteKind.NOTE),
            NoteKind.GOAL,
            {"kind": "note", "goal_status": None, "horizon": None, "target_date": None},
        ),
        (UpdateNote(kind=NoteKind.GOAL), NoteKind.IDEA, {"kind": "goal", "goal_status": "active"}),
        (UpdateNote(kind=NoteKind.GOAL), NoteKind.GOAL, {"kind": "goal"}),
        (
            UpdateNote(kind=NoteKind.GOAL, goal_status=GoalStatus.PAUSED),
            NoteKind.NOTE,
            {"kind": "goal", "goal_status": "paused"},
        ),
        (UpdateNote(pinned=True), NoteKind.NOTE, {"pinned": True}),
    ],
)
def test_goal_fields_policy(record, current, expected):
    """
    Очистить поля плана у бывшей цели, сделать новую цель активной, прочее не трогать
    """
    assert with_goal_fields(record, current).model_dump(exclude_unset=True) == expected


@pytest.mark.parametrize(
    ("title", "body", "expected"),
    [
        ("Заголовок", "Текст", "Заголовок"),
        (None, "\n  \n Первая строка \nВторая", "Первая строка"),
        (None, "Пробежать полумарафон #спорт #план-2027", "Пробежать полумарафон"),
        (None, "Снять #видео про осьминога", "Снять #видео про осьминога"),
        (None, "#идея #пост", "#идея #пост"),
        ("Заголовок #тег", "Текст", "Заголовок #тег"),
    ],
)
def test_heading_uses_title_or_first_line(title, body, expected):
    """
    Назвать запись заголовком, а без него — первой непустой строкой текста без #тегов
    в конце; теги внутри фразы и строку только из тегов не трогать
    """
    assert heading(title, body) == expected


def test_draft_text_keeps_paragraphs_and_escapes_html():
    """
    Пустая строка начинает абзац, перенос внутри абзаца сохраняется, разметка экранируется
    """
    body = "Первый абзац\nвторая строка\r\n\r\n  \n<b>жирно</b> & ещё\n\n"
    assert draft_text(body) == (
        "<p>Первый абзац<br>вторая строка</p><p>&lt;b&gt;жирно&lt;/b&gt; &amp; ещё</p>"
    )
    assert draft_text("") == ""


def test_draft_title_and_plan_fit_publication_limits():
    """
    Заголовок поста — заголовок или первая строка, укороченная до поля публикации;
    план — тексты шагов по порядку
    """
    note = SimpleNamespace(
        title=None,
        body="Очень " * 100 + "\nвторая",
        steps=[SimpleNamespace(text="Первый"), SimpleNamespace(text="Второй")],
    )
    title = draft_title(note)
    assert len(title) == POST_TITLE_LIMIT and title.endswith("…")
    assert draft_plan(note) == ["Первый", "Второй"]


def test_filter_rejects_folder_with_inbox():
    """
    Запись лежит либо в папке, либо во «Входящих»
    """
    with pytest.raises(ValidationError):
        NoteFilter(inbox=True, folder_id=uuid4())


def test_list_query_sort_and_filters():
    """
    Выделить фильтры и сортировку; архив по умолчанию скрыт
    """
    query = NoteListQuery(kind=["idea"], sort_by="updated_at", direction="desc", search=" план ")
    filters = query.filters()
    assert filters.kind == [NoteKind.IDEA] and filters.search == "план"
    assert filters.archived is False
    sort = query.sort()
    assert sort is not None and sort.field.attribute == "updated_at" and sort.descending


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Notes в тестовой базе
    """
    migrate_service("notes", "notes")


@pytest.fixture
async def client(migrated_postgres, monkeypatch):
    """
    Запустить приложение Notes с реальной базой и без связи с Publications
    """
    monkeypatch.delenv("PUBLICATIONS_URL", raising=False)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


@pytest.fixture
def tag():
    """
    Уникальный тег, по которому тест отбирает только свои записи
    """
    return f"t{uuid4().hex[:12]}"


async def create(client: httpx.AsyncClient, **payload) -> str:
    """
    Создать запись и вернуть её UUID
    """
    response = await client.post(ITEMS, json=payload)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def listed(client: httpx.AsyncClient, **params) -> list[dict]:
    """
    Записи первой страницы списка, новые первыми
    """
    response = await client.get(
        ITEMS, params={"sort_by": "created_at", "direction": "desc", **params}
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


@pytest.mark.anyio
async def test_note_crud_and_goal_kind_change(client, tag):
    """
    Создать цель с шагами, прочитать, превратить в заметку и удалить
    """
    note_id = await create(
        client,
        kind="goal",
        title="Пробежать полумарафон",
        horizon="year",
        tags=[tag],
        steps=["Купить кроссовки", "Бегать три раза в неделю"],
    )
    try:
        note = (await client.get(f"{ITEMS}/{note_id}")).json()
        assert note["goal_status"] == "active" and note["horizon"] == "year"
        assert [step["text"] for step in note["steps"]] == [
            "Купить кроссовки",
            "Бегать три раза в неделю",
        ]
        assert [step["position"] for step in note["steps"]] == [0, 1]

        response = await client.patch(f"{ITEMS}/{note_id}", json={"kind": "idea"})
        assert response.status_code == 200
        note = (await client.get(f"{ITEMS}/{note_id}")).json()
        assert note["kind"] == "idea" and note["goal_status"] is None and note["horizon"] is None
        assert len(note["steps"]) == 2

        response = await client.patch(f"{ITEMS}/{note_id}", json={"goal_status": "done"})
        assert response.status_code == 409
        response = await client.patch(f"{ITEMS}/{note_id}", json={"title": None, "body": ""})
        assert response.status_code == 409
    finally:
        response = await client.post(f"{ITEMS}/bulk-delete", json=[note_id])
    assert response.json() == {"deleted": 1}
    assert (await client.get(f"{ITEMS}/{note_id}")).status_code == 404
    assert (await client.patch(f"{ITEMS}/{note_id}", json={"pinned": True})).status_code == 404


@pytest.mark.anyio
async def test_list_filters(client, tag):
    """
    Отобрать записи по виду, отметке плана дня, закреплению и архиву
    """
    idea = await create(client, kind="idea", body="Идея для поста", tags=[tag], day_plan=True)
    note = await create(client, body="Просто мысль", tags=[tag], pinned=True)
    archived = await create(client, body="Старое", tags=[tag])
    await client.patch(f"{ITEMS}/{archived}", json={"archived": True})
    try:
        assert {item["id_"] for item in await listed(client, tag=tag)} == {idea, note}
        assert [item["id_"] for item in await listed(client, tag=tag, kind="idea")] == [idea]
        assert [item["id_"] for item in await listed(client, tag=tag, day_plan=True)] == [idea]
        assert [item["id_"] for item in await listed(client, tag=tag, pinned=True)] == [note]
        assert [item["id_"] for item in await listed(client, tag=tag, archived=True)] == [archived]
        response = await client.get(ITEMS, params={"tag": tag, "inbox": True, "folder_id": idea})
        assert response.status_code == 422
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[idea, note, archived])


@pytest.mark.anyio
async def test_search_finds_word_forms_prefixes_and_steps(client, tag):
    """
    Найти запись по другой форме слова, началу слова и тексту шага
    """
    language = await create(client, body="Хочу выучить испанский язык", tags=[tag])
    trip = await create(
        client, kind="goal", title="Поездка", tags=[tag], steps=["Забронировать гостиницу"]
    )
    try:
        assert [item["id_"] for item in await listed(client, tag=tag, search="языки")] == [language]
        assert [item["id_"] for item in await listed(client, tag=tag, search="испан")] == [language]
        assert [item["id_"] for item in await listed(client, tag=tag, search="гостиниц")] == [trip]
        assert await listed(client, tag=tag, search="100%_") == []
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[language, trip])


@pytest.mark.anyio
async def test_steps_add_update_move_and_delete(client, tag):
    """
    Добавить шаги в конец, отметить, переставить и удалить
    """
    note_id = await create(client, kind="goal", title="Ремонт", tags=[tag], steps=["Обои"])
    try:
        ids = []
        for text in ("Пол", "Свет"):
            response = await client.post(f"{ITEMS}/{note_id}/steps", json={"text": text})
            assert response.status_code == 201
            ids.append(response.json()["id"])
        floor, light = ids

        response = await client.patch(
            f"/notes/steps/{light}", json={"position": 0, "done": True, "day_plan": True}
        )
        assert response.status_code == 200
        steps = (await client.get(f"{ITEMS}/{note_id}")).json()["steps"]
        assert [step["text"] for step in steps] == ["Свет", "Обои", "Пол"]
        assert [step["position"] for step in steps] == [0, 1, 2]
        assert steps[0]["done"] and steps[0]["day_plan"]

        assert (await client.delete(f"/notes/steps/{floor}")).status_code == 200
        assert (await client.delete(f"/notes/steps/{floor}")).status_code == 404
        steps = (await client.get(f"{ITEMS}/{note_id}")).json()["steps"]
        assert [step["text"] for step in steps] == ["Свет", "Обои"]

        missing = await client.post(f"{ITEMS}/{uuid4()}/steps", json={"text": "x"})
        assert missing.status_code == 404
        assert (
            await client.patch(f"/notes/steps/{uuid4()}", json={"done": True})
        ).status_code == 404
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[note_id])


@pytest.mark.anyio
async def test_folders_and_tags(client, tag):
    """
    Создать папку, разложить записи, посчитать теги и «Входящие», удалить папку
    во «Входящие»
    """

    async def inbox_count() -> int:
        """
        Число записей во «Входящих» по ответу сервиса
        """
        return (await client.get("/notes/inbox")).json()["count"]

    name = f"Папка {tag}"
    response = await client.post("/notes/folders", json={"name": name})
    assert response.status_code == 201
    folder_id = response.json()["id"]
    duplicate = await client.post("/notes/folders", json={"name": name.upper()})
    assert duplicate.status_code == 409

    before = await inbox_count()
    inside = await create(client, body="В папке", tags=[tag, f"{tag}x"], folder_id=folder_id)
    inbox = await create(client, body="Во входящих", tags=[tag])
    try:
        folders = {folder["id_"]: folder for folder in (await client.get("/notes/folders")).json()}
        assert folders[folder_id]["count"] == 1 and folders[folder_id]["name"] == name
        assert [item["id_"] for item in await listed(client, tag=tag, folder_id=folder_id)] == [
            inside
        ]
        assert [item["id_"] for item in await listed(client, tag=tag, inbox=True)] == [inbox]
        assert await inbox_count() == before + 1

        tags = {usage["name"]: usage["count"] for usage in (await client.get("/notes/tags")).json()}
        assert tags[tag] == 2 and tags[f"{tag}x"] == 1

        renamed = await client.patch(f"/notes/folders/{folder_id}", json={"name": f"{name}!"})
        assert renamed.status_code == 200
        assert (await client.delete(f"/notes/folders/{folder_id}")).status_code == 200
        assert (await client.delete(f"/notes/folders/{folder_id}")).status_code == 404
        assert (await client.get(f"{ITEMS}/{inside}")).json()["folder_id"] is None
        assert await inbox_count() == before + 2

        missing_folder = await client.patch(f"{ITEMS}/{inside}", json={"folder_id": folder_id})
        assert missing_folder.status_code == 409
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[inside, inbox])


@pytest.mark.anyio
async def test_day_plan_offers_flagged_notes_and_open_steps(client, tag):
    """
    Предложить отмеченные записи и несделанные отмеченные шаги; архив, сделанные шаги
    и завершённые цели не предлагать
    """
    idea = await create(client, kind="idea", body=f"{tag}\nвторая строка", day_plan=True)
    goal = await create(client, kind="goal", title=f"Цель {tag}", steps=["Первый", "Второй"])
    done_goal = await create(
        client, kind="goal", title=f"Готово {tag}", goal_status="done", day_plan=True
    )
    hidden = await create(client, body=f"Архив {tag}", day_plan=True)
    await client.patch(f"{ITEMS}/{hidden}", json={"archived": True})
    try:
        first, second = (await client.get(f"{ITEMS}/{goal}")).json()["steps"]
        await client.patch(f"/notes/steps/{first['id_']}", json={"day_plan": True})
        await client.patch(f"/notes/steps/{second['id_']}", json={"day_plan": True, "done": True})

        response = await client.get("/notes/day-plan")
        assert response.status_code == 200
        picks = response.json()
        mine = {idea, goal, done_goal, hidden}
        assert [
            (note["id_"], note["kind"], note["title"])
            for note in picks["notes"]
            if note["id_"] in mine
        ] == [(idea, "idea", tag)]
        assert [step for step in picks["steps"] if step["note_id"] in mine] == [
            {"id_": first["id_"], "note_id": goal, "text": "Первый", "note_title": f"Цель {tag}"}
        ]
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[idea, goal, done_goal, hidden])


@pytest.fixture
async def publications_http(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить настоящее приложение Publications без дневника и отдать клиент к нему
    """
    migrate_service("publications", "publications")
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "publications"))
    monkeypatch.setenv("CREDENTIALS_URL", "")
    monkeypatch.delenv("DIARY_URL", raising=False)
    async with (
        publications_app.router.lifespan_context(publications_app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=publications_app), base_url="http://publications"
        ) as http,
    ):
        yield http


def drafter(http: httpx.AsyncClient, url: str = "http://publications") -> PostDrafter:
    """
    Заготовки постов через указанный клиент Publications
    """
    return PostDrafter(
        DatabaseEngine(database_url()),
        cast(Callable[[AsyncSession], Notes], NoteRepository),
        HttpPublications(http, url),
    )


@pytest.mark.anyio
async def test_publication_draft_needs_publications(client):
    """
    Без адреса Publications кнопки заготовки нет, а запрос получает 503
    """
    assert (await client.get("/notes/features")).json() == {"publications": False}
    response = await client.post(f"{ITEMS}/{uuid4()}/publication-draft")
    assert response.status_code == 503
    assert (await client.post("/notes/publication-links/sync")).status_code == 503


@pytest.mark.anyio
async def test_publication_draft_from_note(client, publications_http, tag):
    """
    Создать заготовку из записи один раз, пересоздать после удаления и сообщить
    о недоступности Publications
    """
    app.state.post_drafter = drafter(publications_http)
    note_id = await create(
        client,
        kind="idea",
        title="Пост про осьминогов",
        body="У осьминога три сердца.\n\nИ голубая кровь <!>",
        tags=[tag],
        steps=["Найти фото", "Проверить факты"],
    )
    drafts: list[str] = []
    try:
        assert (await client.get("/notes/features")).json() == {"publications": True}
        first = await client.post(f"{ITEMS}/{note_id}/publication-draft")
        assert first.status_code == 201, first.text
        drafts.append(first.json()["id"])
        draft = (await publications_http.get(f"/publications/{drafts[0]}")).json()
        assert draft["title"] == "Пост про осьминогов" and draft["status"] == "draft"
        assert draft["text"] == "<p>У осьминога три сердца.</p><p>И голубая кровь &lt;!&gt;</p>"
        assert draft["plan"] == [
            {"text": "Найти фото", "done": False},
            {"text": "Проверить факты", "done": False},
        ]
        note = (await client.get(f"{ITEMS}/{note_id}")).json()
        assert note["publication_id"] == drafts[0]

        again = await client.post(f"{ITEMS}/{note_id}/publication-draft")
        assert again.json()["id"] == drafts[0]

        await publications_http.post("/publications/bulk-delete", json=drafts)
        assert (await client.post("/notes/publication-links/sync")).json() == {"cleared": 1}
        assert (await client.get(f"{ITEMS}/{note_id}")).json()["publication_id"] is None
        renewed = await client.post(f"{ITEMS}/{note_id}/publication-draft")
        drafts.append(renewed.json()["id"])
        assert drafts[1] != drafts[0]
        assert (await client.post(f"{ITEMS}/{uuid4()}/publication-draft")).status_code == 404

        def refuse(request: httpx.Request) -> httpx.Response:
            """
            Изобразить недоступный Publications
            """
            raise httpx.ConnectError("нет связи", request=request)

        async with httpx.AsyncClient(transport=httpx.MockTransport(refuse)) as offline:
            app.state.post_drafter = drafter(offline, "http://p")
            response = await client.post(f"{ITEMS}/{note_id}/publication-draft")
        assert response.status_code == 503
        assert response.json()["detail"] == "Публикации сейчас недоступны, попробуй позже"
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[note_id])
        await publications_http.post("/publications/bulk-delete", json=drafts)


@pytest.mark.anyio
async def test_telegram_notes_client_against_service(client, tag):
    """
    Клиент бота работает с настоящим Notes: запись с тегами, смена вида и отметки,
    последние, поиск, активные цели и понятный отказ без публикаций
    """
    notes = HttpNotes(client, "http://test")
    note_id = await notes.create(f"Выучить испанский #{tag}", [tag])
    try:
        note = await notes.note(note_id)
        assert note is not None and note["tags"] == [tag] and note["kind"] == "note"
        assert await notes.update(note_id, {"kind": "goal", "day_plan": True})
        note = await notes.note(note_id)
        assert (note["kind"], note["goal_status"], note["day_plan"]) == ("goal", "active", True)
        assert note_id in [item["id_"] for item in await notes.recent(100)]
        assert [item["id_"] for item in await notes.search(tag, 10)] == [note_id]
        assert note_id in [item["id_"] for item in await notes.goals(100)]
        with pytest.raises(SectionUnavailableError, match="Публикации не подключены"):
            await notes.draft_post(note_id)
        assert await notes.note(str(uuid4())) is None
        assert await notes.update(str(uuid4()), {"day_plan": True}) is False
    finally:
        await client.post(f"{ITEMS}/bulk-delete", json=[note_id])
