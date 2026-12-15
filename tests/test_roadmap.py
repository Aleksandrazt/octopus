"""
Проверки сервиса планов проекта
"""

from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from services.roadmap.config import ROADMAP_FILE
from services.roadmap.main import app
from services.roadmap.parser import parse_roadmap
from services.roadmap.schema import Progress
from services.roadmap.service import RoadmapService, RoadmapUnavailable

pytestmark = pytest.mark.anyio

MODIFIED = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)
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
- [ ] Сортировка по цене
  с учётом валюты и [ссылкой](a.md)

```text
- [ ] Это пример в блоке кода, не пункт
```

### Дневник

- [x] Календарь
- [X] Видео

## Планы развития

### Дела на день

- [ ] Список дел
- [ ] ChatGPT

### Только текст

Описание без флажков.
"""


def test_parse_roadmap_reads_parts_sections_and_stages():
    """
    Разобрать части, разделы, этапы, продолжение пункта и пропустить блок кода
    """
    roadmap = parse_roadmap(DOCUMENT, MODIFIED)

    assert roadmap.title == "Этапы и прогресс"
    assert roadmap.updated == "15 декабря 2026 года"
    assert [(s.title, s.status, s.result) for s in roadmap.stages] == [
        ("1. Инфраструктура", "Реализовано", "Приложения и CI"),
        ("2. Данные", "Частично", "Миграции"),
    ]
    assert [part.title for part in roadmap.parts] == ["Что сделано", "Планы развития"]
    done, plans = roadmap.parts
    assert [s.title for s in done.sections] == ["Что сделано", "Покупки", "Дневник"]
    purchases = done.sections[1]
    assert purchases.items[1].text == "Сортировка по цене с учётом валюты и ссылкой"
    assert purchases.progress is Progress.IN_PROGRESS
    assert done.sections[2].progress is Progress.DONE
    assert plans.sections[0].progress is Progress.PLANNED
    assert plans.sections[1].progress is Progress.NOTES
    assert (done.counts.done, done.counts.total, done.counts.percent) == (4, 5, 80)
    assert (roadmap.counts.done, roadmap.counts.total, roadmap.counts.percent) == (4, 7, 57)


def test_parse_empty_document_has_no_parts():
    """
    Пустой документ даёт пустые планы без деления на ноль
    """
    roadmap = parse_roadmap("", MODIFIED)
    assert roadmap.parts == [] and roadmap.updated is None and roadmap.counts.percent == 0


def test_project_progress_document_parses():
    """
    Настоящий docs/progress.md разбирается, и в нём есть планы развития с пунктами
    """
    roadmap = RoadmapService(Path(__file__).parents[1] / "docs" / "progress.md").read()
    plans = next(part for part in roadmap.parts if part.title == "Планы развития")
    assert plans.counts.total > 0 and roadmap.stages


def test_service_reports_missing_document(tmp_path):
    """
    Отсутствующий документ — ожидаемая ошибка, а не падение
    """
    with pytest.raises(RoadmapUnavailable):
        RoadmapService(tmp_path / "missing.md").read()


async def roadmap_get(monkeypatch, path: Path) -> httpx.Response:
    """
    Запросить /roadmap у сервиса с документом по указанному пути
    """
    monkeypatch.setenv(ROADMAP_FILE, str(path))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://roadmap.test"
    ) as client:
        return await client.get("/roadmap")


async def test_api_returns_roadmap_and_sees_file_changes(monkeypatch, tmp_path):
    """
    Вернуть разобранные планы и показать правку файла без перезапуска
    """
    document = tmp_path / "progress.md"
    document.write_text(DOCUMENT, "utf-8")
    first = (await roadmap_get(monkeypatch, document)).json()
    assert first["counts"] == {"done": 4, "total": 7, "percent": 57}
    assert first["parts"][1]["sections"][0]["progress"] == "planned"

    document.write_text(DOCUMENT.replace("- [ ] Список дел", "- [x] Список дел"), "utf-8")
    second = (await roadmap_get(monkeypatch, document)).json()
    assert second["counts"]["done"] == 5
    assert second["parts"][1]["sections"][0]["progress"] == "in_progress"


async def test_api_reports_unavailable_document(monkeypatch, tmp_path):
    """
    Без документа ответить 503 с понятной причиной
    """
    response = await roadmap_get(monkeypatch, tmp_path / "missing.md")
    assert response.status_code == 503
    assert "Документ планов недоступен" in response.json()["detail"]
