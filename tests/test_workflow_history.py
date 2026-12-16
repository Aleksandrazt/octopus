"""
Проверки журнала запусков разработки: отбор, заголовок задачи и порядок
"""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import delete, text

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.workflow.development_contract import (
    DevelopmentRunRecord,
    HistoryFilter,
    RunSubject,
    run_subject,
)
from services.workflow.development_repository import DevelopmentRepository
from services.workflow.development_service import DevelopmentRunService
from services.workflow.main import app, get_development
from services.workflow.models import ScenarioRun
from services.workflow.run_types import RunStatus
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Scenario
from tests.postgres import migrate_service

pytestmark = pytest.mark.anyio


async def test_history_endpoint_passes_filters_and_returns_title():
    """
    Маршрут передаёт сервису отбор по проекту, задаче и состояниям и отдаёт заголовок
    """
    project_id, run_id = uuid4(), uuid4()
    development = AsyncMock(spec=DevelopmentRunService)
    development.development_history.return_value = [
        DevelopmentRunRecord(
            run_id,
            datetime(2026, 12, 16, tzinfo=UTC),
            RunStatus.WAITING_FOR_INPUT,
            "review",
            project_id,
            12,
            "Экспорт отчёта",
        )
    ]
    app.dependency_overrides[get_development] = lambda: development
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.get(
                "/development/runs",
                params={
                    "project_id": str(project_id),
                    "bitrix_task_id": 12,
                    "status": ["running", "waiting_for_input"],
                    "limit": 5,
                },
            )
            plain = await client.get("/development/runs")
            invalid = await client.get("/development/runs", params={"status": "paused"})
    finally:
        app.dependency_overrides.pop(get_development)
    assert response.status_code == 200, response.text
    assert response.json()[0]["title"] == "Экспорт отчёта"
    assert response.json()[0]["status"] == "waiting_for_input"
    first_call, plain_call = development.development_history.await_args_list
    assert first_call.args == (
        5,
        0,
        HistoryFilter(project_id, 12, frozenset({RunStatus.RUNNING, RunStatus.WAITING_FOR_INPUT})),
    )
    assert plain.status_code == 200
    assert plain_call.args == (20, 0, HistoryFilter())
    assert invalid.status_code == 422


@pytest.mark.parametrize("subject", [RunSubject(uuid4(), 42, "Экспорт"), None])
async def test_run_includes_development_subject(subject):
    """
    Ответ о запуске разработки содержит проект, задачу и заголовок, у прочих запусков их нет
    """
    run_id = uuid4()
    development = AsyncMock(spec=DevelopmentRunService)
    state = ScenarioState(run_id, "implementation", uuid4())
    development.read_run.return_value = (state, subject)
    app.dependency_overrides[get_development] = lambda: development
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.get(f"/runs/{run_id}")
    finally:
        app.dependency_overrides.pop(get_development)
    body = response.json()
    assert response.status_code == 200, response.text
    assert body["run_id"] == str(run_id) and body["step"] == "implementation"
    if subject is None:
        assert not {"project_id", "bitrix_task_id", "title"} & body.keys()
    else:
        assert (body["project_id"], body["bitrix_task_id"], body["title"]) == (
            str(subject.project_id),
            42,
            "Экспорт",
        )


def development_run(project_id, task_id, status, created_at, title="Задача"):
    """
    Собирает строку сценария разработки с входом первого шага
    """
    step_input = {"project_id": str(project_id), "bitrix_task_id": task_id}
    if title is not None:
        step_input["title"] = title
    return ScenarioRun(
        id=uuid4(),
        active=status == RunStatus.RUNNING,
        definition={
            "category": "development",
            "steps": [{"id": "implementation", "type": "claude_develop", "input": step_input}],
        },
        progress={"status": status, "step": "implementation"},
        created_at=created_at,
    )


async def test_history_filters_on_postgres():
    """
    Журнал отбирает запуски по проекту, задаче и состояниям, новые сверху
    """
    migrate_service("workflow", "workflow")
    engine = DatabaseEngine(database_url())
    project, other = uuid4(), uuid4()
    now = datetime.now(UTC)
    rows = [
        development_run(project, 12, RunStatus.SUCCEEDED, now - timedelta(minutes=3), "Старый"),
        development_run(project, 12, RunStatus.WAITING_FOR_INPUT, now - timedelta(minutes=2)),
        development_run(project, 13, RunStatus.RUNNING, now - timedelta(minutes=1), None),
        development_run(other, 12, RunStatus.RUNNING, now),
    ]
    try:
        async with engine.transaction() as db:
            db.add_all(rows)
        async with engine.transaction() as db:
            repository = DevelopmentRepository(db)
            by_project = await repository.history(10, 0, HistoryFilter(project_id=project))
            by_task = await repository.history(
                10, 0, HistoryFilter(project_id=project, bitrix_task_id=12)
            )
            active = await repository.history(
                10,
                0,
                HistoryFilter(
                    project_id=project,
                    statuses=frozenset({RunStatus.RUNNING, RunStatus.WAITING_FOR_INPUT}),
                ),
            )
            paged = await repository.history(1, 1, HistoryFilter(project_id=project))
            await db.execute(text("SET LOCAL enable_seqscan = off"))
            indexed = "\n".join(
                row[0]
                for row in await db.execute(
                    text(
                        "EXPLAIN SELECT id FROM workflow.scenarios WHERE "
                        "definition ->> 'category' = 'development' AND "
                        "(definition -> 'steps' -> 0 -> 'input' ->> 'project_id') = :project "
                        "ORDER BY created_at DESC"
                    ).bindparams(project=str(project))
                )
            )
    finally:
        async with engine.transaction() as db:
            await db.execute(delete(ScenarioRun).where(ScenarioRun.id.in_([r.id for r in rows])))
        await engine.dispose()
    assert [record.run_id for record in by_project] == [rows[2].id, rows[1].id, rows[0].id]
    assert [record.title for record in by_project] == ["", "Задача", "Старый"]
    assert [record.run_id for record in by_task] == [rows[1].id, rows[0].id]
    assert [record.status for record in active] == [RunStatus.RUNNING, RunStatus.WAITING_FOR_INPUT]
    assert [record.run_id for record in paged] == [rows[1].id]
    assert "scenarios_development_project" in indexed


def test_run_subject_reads_first_step_of_development_runs():
    """
    Задача берётся из входа первого шага; у других запусков и повреждённых снимков её нет
    """
    project = uuid4()

    def scenario(category, step_input):
        steps = [{"id": "implementation", "type": "claude_develop", "input": step_input}]
        return Scenario.model_validate({"category": category, "steps": steps})

    full = {"project_id": str(project), "bitrix_task_id": 12, "title": "Экспорт"}
    assert run_subject(scenario("development", full)) == RunSubject(project, 12, "Экспорт")
    untitled = {"project_id": str(project), "bitrix_task_id": "13"}
    assert run_subject(scenario("development", untitled)) == RunSubject(project, 13, "")
    assert run_subject(scenario(None, full)) is None
    assert run_subject(scenario("development", {"project_id": "x"})) is None
