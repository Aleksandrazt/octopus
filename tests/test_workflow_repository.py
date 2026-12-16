"""
Проверки изоляции повреждённых запусков и схемы хранилища Workflow
"""

from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from services.workflow.models import ScenarioRun
from services.workflow.scenario_repository import CORRUPT_RUN_ERROR, ScenarioRepository
from tests.postgres import migrate_service

pytestmark = pytest.mark.anyio


async def test_invalid_run_is_quarantined_without_losing_next_command():
    """
    Исключает некорректный запуск и продолжает разбор последующих записей
    """
    definition = {"steps": [{"id": "step", "type": "echo", "input": {}}]}
    first = ScenarioRun(id=uuid4(), active=True, definition=definition, progress={"step": "step"})
    missing = ScenarioRun(id=uuid4(), active=True, definition=definition, progress={"step": "step"})
    run_id, task_id = uuid4(), uuid4()
    valid = ScenarioRun(
        id=run_id,
        active=True,
        definition=definition,
        progress={
            "run_id": str(run_id),
            "step": "step",
            "task_id": str(task_id),
        },
    )
    session = AsyncMock()
    session.execute.return_value = [
        (first, uuid4(), True),
        (missing, None, None),
        (valid, task_id, True),
    ]
    repository = ScenarioRepository(session)
    snapshots = await repository.claim_pending()
    assert [state.run_id for _, state, _ in snapshots] == [run_id]
    for row in (first, missing):
        assert not row.active
        assert row.progress["status"] == "failed"
        session.get.return_value = row
        assert (await repository.get(row.id)).error == CORRUPT_RUN_ERROR
    assert valid.checked_at is not None


def test_workflow_migrations_match_models():
    """
    Миграции Workflow применяются повторно и совпадают с моделями, включая прежние таблицы
    """
    migrate_service("workflow", "workflow")
