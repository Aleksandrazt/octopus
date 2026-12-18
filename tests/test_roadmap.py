"""
Проверки сервиса планов проекта
"""

from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, text

from services.common.db.config import database_url
from services.roadmap.config import ROADMAP_FILE
from services.roadmap.enums import ItemPriority, ItemStatus
from services.roadmap.export import item_line, render_markdown
from services.roadmap.main import app
from services.roadmap.parser import parse_item, parse_roadmap
from services.roadmap.schema import (
    PlanItem,
    PlanPart,
    PlanSection,
    Progress,
    Roadmap,
    Stage,
    UpdateItem,
)
from tests.postgres import migrate_service

DOCUMENT = """# Этапы и прогресс

Обновлено: 15 декабря 2026 года.

## Где остановились

Просто текст без пунктов.

## Карта этапов

| Этап | Статус | Результат |
| --- | --- | --- |
| 1. Инфраструктура | Реализовано | Приложения и **CI** |
| 2. Данные | Частично | [Миграции](docs/x.md) |

## Что сделано

- [x] Пункт части без раздела

### Покупки

- [x] Список с ценой
- [ ] [в работе] [высокий приоритет] Сортировка по цене
  с учётом валюты и [ссылкой](a.md)

```text
- [ ] Это пример в блоке кода, не пункт
```

### Дневник

- [x] Календарь
- [X] [отменено] Видео

## Планы развития

### Дела на день

- [ ] Список дел
- [ ] [низкий приоритет] ChatGPT

### Только текст

Описание без флажков.
"""


def outline(roadmap: Roadmap) -> list:
    """
    Части, разделы и пункты без идентификаторов для сравнения
    """
    return [
        (
            part.title,
            [
                (section.title, [(i.text, i.status, i.priority) for i in section.items])
                for section in part.sections
            ],
        )
        for part in roadmap.parts
    ]


def as_roadmap(markdown: str) -> Roadmap:
    """
    Разобрать документ и собрать из него планы так, как их вернул бы сервис
    """
    parsed = parse_roadmap(markdown)
    return Roadmap(
        modified_at=None,
        stages=[Stage(title=s.title, status=s.status, result=s.result) for s in parsed.stages],
        parts=[
            PlanPart(
                id_=uuid4(),
                title=part.title,
                sections=[
                    PlanSection(
                        id_=uuid4(),
                        title=section.title,
                        items=[
                            PlanItem(id_=uuid4(), text=i.text, status=i.status, priority=i.priority)
                            for i in section.items
                        ],
                    )
                    for section in part.sections
                ],
            )
            for part in parsed.parts
        ],
    )


def test_parse_reads_parts_sections_tags_and_stages():
    """
    Разобрать части, разделы, метки, этапы, продолжение пункта и пропустить блок кода
    """
    roadmap = as_roadmap(DOCUMENT)

    assert [(s.title, s.status, s.result) for s in roadmap.stages] == [
        ("1. Инфраструктура", "Реализовано", "Приложения и CI"),
        ("2. Данные", "Частично", "Миграции"),
    ]
    assert outline(roadmap) == [
        (
            "Что сделано",
            [
                ("Что сделано", [("Пункт части без раздела", ItemStatus.DONE, None)]),
                (
                    "Покупки",
                    [
                        ("Список с ценой", ItemStatus.DONE, None),
                        (
                            "Сортировка по цене с учётом валюты и ссылкой",
                            ItemStatus.IN_PROGRESS,
                            ItemPriority.HIGH,
                        ),
                    ],
                ),
                (
                    "Дневник",
                    [("Календарь", ItemStatus.DONE, None), ("Видео", ItemStatus.CANCELLED, None)],
                ),
            ],
        ),
        (
            "Планы развития",
            [
                (
                    "Дела на день",
                    [
                        ("Список дел", ItemStatus.PLANNED, None),
                        ("ChatGPT", ItemStatus.PLANNED, ItemPriority.LOW),
                    ],
                ),
                ("Только текст", []),
            ],
        ),
    ]


def test_progress_ignores_cancelled_items():
    """
    Отменённые пункты не входят в счётчики; начатый пункт делает раздел «в работе»
    """
    done, plans = as_roadmap(DOCUMENT).parts
    purchases, diary = done.sections[1], done.sections[2]
    assert purchases.progress is Progress.IN_PROGRESS
    assert diary.progress is Progress.DONE and diary.counts.total == 1
    assert plans.sections[0].progress is Progress.PLANNED
    assert plans.sections[1].progress is Progress.NOTES
    assert (done.counts.done, done.counts.total, done.counts.percent) == (3, 4, 75)
    assert as_roadmap("").counts.percent == 0


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("[в работе] Текст", ("Текст", ItemStatus.IN_PROGRESS, None)),
        (
            "[Высокий приоритет] [отменено] Текст",
            ("Текст", ItemStatus.CANCELLED, ItemPriority.HIGH),
        ),
        ("[черновик] Текст", ("[черновик] Текст", ItemStatus.PLANNED, None)),
    ],
)
def test_parse_item_tags(line, expected):
    """
    Метки состояния и приоритета снимаются с начала текста, незнакомые остаются в тексте
    """
    item = parse_item(line, checked=False)
    assert (item.text, item.status, item.priority) == expected


def test_export_round_trips_through_parser():
    """
    Выгрузка начинается с заголовка документа и снова разбирается в те же части,
    разделы, пункты и этапы
    """
    roadmap = as_roadmap(DOCUMENT)
    markdown = render_markdown(roadmap)
    assert markdown.startswith("# Этапы и прогресс «Осьминога»\n\n## ")
    assert "- [ ] [в работе] [высокий приоритет] Сортировка по цене" in markdown
    assert "- [x] [отменено] Видео" in markdown
    again = as_roadmap(markdown)
    assert outline(again) == outline(roadmap)
    assert again.stages == roadmap.stages


def test_export_keeps_section_named_like_part_after_others():
    """
    Раздел с именем части не первым получает заголовок, иначе пункты слились бы с соседом
    """
    item = PlanItem(id_=uuid4(), text="Пункт", status=ItemStatus.PLANNED, priority=None)
    part = PlanPart(
        id_=uuid4(),
        title="Часть",
        sections=[
            PlanSection(id_=uuid4(), title="Другой", items=[item]),
            PlanSection(id_=uuid4(), title="Часть", items=[item]),
        ],
    )
    roadmap = Roadmap(modified_at=None, stages=[], parts=[part])
    assert outline(as_roadmap(render_markdown(roadmap))) == outline(roadmap)
    assert item_line(item) == "- [ ] Пункт"


def test_project_progress_document_parses_and_round_trips():
    """
    Настоящий docs/progress.md разбирается без повторов разделов и без потерь при выгрузке
    """
    document = (Path(__file__).parents[1] / "docs" / "progress.md").read_text("utf-8")
    roadmap = as_roadmap(document)
    plans = next(part for part in roadmap.parts if part.title == "Планы развития")
    assert plans.counts.total > 0 and roadmap.stages
    for part in roadmap.parts:
        titles = [section.title for section in part.sections]
        assert len(titles) == len(set(titles)), part.title
    assert outline(as_roadmap(render_markdown(roadmap))) == outline(roadmap)


def test_update_item_rejects_null_for_required_fields():
    """
    Текст и состояние нельзя стереть, приоритет можно снять
    """
    for field in ("text", "status", "section_id", "position"):
        with pytest.raises(ValueError):
            UpdateItem(**{field: None})
    assert UpdateItem(priority=None).model_dump(exclude_unset=True) == {"priority": None}


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Roadmap в тестовой базе
    """
    migrate_service("roadmap", "roadmap")


@pytest.fixture
def empty_roadmap(migrated_postgres):
    """
    Очистить планы: перенос из документа работает только с пустым хранилищем
    """
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE roadmap.parts, roadmap.stages CASCADE"))
    finally:
        engine.dispose()


@pytest.fixture
async def client(empty_roadmap, monkeypatch, tmp_path):
    """
    Запустить приложение Roadmap с реальной базой и тестовым документом
    """
    document = tmp_path / "progress.md"
    document.write_text(DOCUMENT, "utf-8")
    monkeypatch.setenv(ROADMAP_FILE, str(document))
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://roadmap.test"
        ) as client,
    ):
        yield client


async def section_items(client, part: int, section: int) -> list[str]:
    """
    Тексты пунктов раздела по порядку
    """
    roadmap = (await client.get("/roadmap")).json()
    return [item["text"] for item in roadmap["parts"][part]["sections"][section]["items"]]


@pytest.mark.anyio
async def test_import_is_done_once(client):
    """
    Перенести документ в пустую базу, а повторный перенос ничего не меняет
    """
    empty = (await client.get("/roadmap")).json()
    assert empty["parts"] == [] and empty["modified_at"] is None

    first = (await client.post("/roadmap/import")).json()
    assert first == {"imported": True, "parts": 2, "sections": 5, "items": 7}
    assert (await client.post("/roadmap/import")).json()["imported"] is False

    roadmap = (await client.get("/roadmap")).json()
    assert roadmap["counts"] == {"done": 3, "total": 6, "percent": 50}
    assert len(roadmap["stages"]) == 2 and roadmap["modified_at"] is not None
    sorting = roadmap["parts"][0]["sections"][1]["items"][1]
    assert sorting["status"] == "in_progress" and sorting["priority"] == "high"
    assert sorting["done"] is False

    exported = (await client.get("/roadmap/export")).json()["markdown"]
    assert exported.startswith("# Этапы и прогресс «Осьминога»\n\n## Карта этапов")
    assert "[в работе] [высокий приоритет]" in exported


@pytest.mark.anyio
async def test_edit_reorder_and_move_items(client):
    """
    Добавить, изменить, переставить, перенести и удалить пункт и раздел
    """
    part = (await client.post("/roadmap/parts", json={"title": "Планы"})).json()["id"]
    first = (await client.post("/roadmap/sections", json={"part_id": part, "title": "A"})).json()
    second = (await client.post("/roadmap/sections", json={"part_id": part, "title": "B"})).json()
    ids = [
        (
            await client.post(
                "/roadmap/items", json={"section_id": first["id"], "text": f" {text} "}
            )
        ).json()["id"]
        for text in ("один", "два", "три")
    ]
    assert await section_items(client, 0, 0) == ["один", "два", "три"]

    url = f"/roadmap/items/{ids[2]}"
    patch = {"position": 0, "status": "done", "priority": "high", "text": "три!"}
    assert (await client.patch(url, json=patch)).status_code == 200
    assert await section_items(client, 0, 0) == ["три!", "один", "два"]
    assert (await client.patch(url, json={"priority": None})).status_code == 200

    moved = await client.patch(f"/roadmap/items/{ids[0]}", json={"section_id": second["id"]})
    assert moved.status_code == 200
    assert await section_items(client, 0, 0) == ["три!", "два"]
    assert await section_items(client, 0, 1) == ["один"]

    assert (
        await client.patch(f"/roadmap/items/{ids[1]}", json={"position": 99})
    ).status_code == 200
    assert await section_items(client, 0, 0) == ["три!", "два"]

    rename = await client.patch(f"/roadmap/sections/{second['id']}", json={"title": "A"})
    assert rename.status_code == 409
    assert (await client.delete(f"/roadmap/sections/{first['id']}")).status_code == 200
    roadmap = (await client.get("/roadmap")).json()
    assert [s["title"] for s in roadmap["parts"][0]["sections"]] == ["B"]
    assert (await client.patch(url, json={"text": "x"})).status_code == 404


async def part_titles(client) -> list[tuple[str, list[str]]]:
    """
    Части по порядку с названиями своих разделов
    """
    roadmap = (await client.get("/roadmap")).json()
    return [(p["title"], [s["title"] for s in p["sections"]]) for p in roadmap["parts"]]


@pytest.mark.anyio
async def test_reorder_parts_and_move_section_between_parts(client):
    """
    Переставить части и перенести раздел с пунктами в другую часть на нужное место
    """
    first, second, third = [
        (await client.post("/roadmap/parts", json={"title": title})).json()["id"]
        for title in ("Первая", "Вторая", "Третья")
    ]
    assert (await client.patch(f"/roadmap/parts/{third}", json={"position": 0})).status_code == 200
    assert [title for title, _ in await part_titles(client)] == ["Третья", "Первая", "Вторая"]

    sections = {}
    for part, title in ((first, "A"), (second, "B"), (second, "C")):
        body = {"part_id": part, "title": title}
        sections[title] = (await client.post("/roadmap/sections", json=body)).json()["id"]
    await client.post("/roadmap/items", json={"section_id": sections["A"], "text": "пункт"})

    moved = await client.patch(
        f"/roadmap/sections/{sections['A']}", json={"part_id": second, "position": 1}
    )
    assert moved.status_code == 200
    assert await part_titles(client) == [
        ("Третья", []),
        ("Первая", []),
        ("Вторая", ["B", "A", "C"]),
    ]
    roadmap = (await client.get("/roadmap")).json()
    assert roadmap["parts"][2]["sections"][1]["items"][0]["text"] == "пункт"

    duplicate = await client.post("/roadmap/sections", json={"part_id": third, "title": "B"})
    assert duplicate.status_code == 201
    conflict = await client.patch(
        f"/roadmap/sections/{duplicate.json()['id']}", json={"part_id": second}
    )
    assert conflict.status_code == 409
    gone = await client.patch(f"/roadmap/sections/{sections['B']}", json={"part_id": str(uuid4())})
    assert gone.status_code == 422 and gone.json()["detail"] == "Часть не найдена"


@pytest.mark.anyio
async def test_import_rejects_too_long_record_without_partial_data(client, tmp_path):
    """
    Слишком длинная запись документа — 422 с её началом, а в базе ничего не остаётся
    """
    long_text = "Очень длинный пункт " * 120
    (tmp_path / "progress.md").write_text(DOCUMENT + f"\n- [ ] {long_text}\n", "utf-8")
    response = await client.post("/roadmap/import")
    assert response.status_code == 422
    assert response.json()["detail"].startswith("Запись «Очень длинный пункт")
    assert (await client.get("/roadmap")).json()["parts"] == []


@pytest.mark.anyio
async def test_reports_missing_parents_and_records(client):
    """
    Ссылка на несуществующий раздел — 422, на несуществующую запись — 404
    """
    missing = str(uuid4())
    created = await client.post("/roadmap/items", json={"section_id": missing, "text": "x"})
    assert created.status_code == 422 and created.json()["detail"] == "Раздел не найден"
    section = await client.post("/roadmap/sections", json={"part_id": missing, "title": "x"})
    assert section.status_code == 422
    assert (await client.delete(f"/roadmap/parts/{missing}")).status_code == 404
    assert (await client.patch(f"/roadmap/items/{missing}", json={})).status_code == 404
    blank = await client.post("/roadmap/parts", json={"title": "  "})
    assert blank.status_code == 422


@pytest.mark.anyio
async def test_import_reports_unavailable_document(client, tmp_path):
    """
    Без документа перенос отвечает 503 с понятной причиной
    """
    (tmp_path / "progress.md").unlink()
    response = await client.post("/roadmap/import")
    assert response.status_code == 503
    assert "Документ планов недоступен" in response.json()["detail"]
