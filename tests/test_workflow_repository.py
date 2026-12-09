"""
Проверки изоляции повреждённых запусков и настроек уведомлений
"""

from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest

from services.workflow.development_policy import DevelopmentCategory
from services.workflow.models import ScenarioRun
from services.workflow.run_types import RunStatus
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_repository import CORRUPT_RUN_ERROR, ScenarioRepository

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


async def test_notifications_are_opt_in():
    """
    Регистрирует переход только при подключённой очереди уведомлений
    """
    db = AsyncMock()
    state = ScenarioState(uuid4(), "drafts", uuid4(), status=RunStatus.SUCCEEDED)
    await DevelopmentCategory().after_transition(db, state)
    assert not db.mock_calls
    repository = AsyncMock()
    factory = Mock(return_value=repository)
    await DevelopmentCategory(factory).after_transition(db, state)
    factory.assert_called_once_with(db)
    repository.enqueue.assert_awaited_once_with(state.run_id, "succeeded")
