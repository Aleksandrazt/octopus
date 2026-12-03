"""
Проверки операций Workflow и восстановления фонового публикатора
"""

import asyncio
from contextlib import asynccontextmanager, suppress
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest

from services.common.constant.enums import TaskStatus
from services.common.scheduling import LoopHealth, periodically
from services.common.schemas.task import TaskState
from services.common.task_queue import TaskQueueRepository
from services.workflow.main import app, get_service
from services.workflow.responses import RunResponse
from services.workflow.scenario import Scenario, ScenarioState
from services.workflow.scenario_repository import StoredProgress
from services.workflow.service import (
    StateUnavailable,
    WorkflowConflict,
    WorkflowRecordMissing,
    WorkflowService,
)

pytestmark = pytest.mark.anyio


async def test_existing_progress_decodes_and_keeps_wire_shape():
    """
    Проверяет совместимость JSONB и HTTP со снимком, созданным до разделения моделей
    """
    snapshot = {
        "run_id": str(uuid4()),
        "status": "running",
        "step": "next",
        "task_id": str(uuid4()),
        "completed": {"first": {"task_id": str(uuid4()), "result": {"value": True}}},
        "error": None,
    }
    state = StoredProgress.model_validate(snapshot).to_domain()
    assert StoredProgress.model_validate(state).model_dump(mode="json") == snapshot
    assert RunResponse.model_validate(state).model_dump(mode="json") == snapshot


async def test_corrupt_result_does_not_block_next_run():
    """
    Завершает повреждённый шаг ошибкой и сохраняет следующий результат в той же порции
    """
    scenario = Scenario.model_validate({"steps": [{"id": "a", "type": "echo", "input": {}}]})
    first, second = [ScenarioState(run_id=uuid4(), step="a", task_id=uuid4()) for _ in range(2)]
    scenarios = AsyncMock()
    scenarios.claim_pending.return_value = [(scenario, first, True), (scenario, second, True)]
    redis = AsyncMock()
    redis.hgetall.side_effect = [
        {"status": "succeeded", "result": "{"},
        {"status": "succeeded", "result": '{"ok":true}'},
    ]
    engine = Mock(transaction=Mock(return_value=AsyncMock()))
    await WorkflowService(
        engine, TaskQueueRepository(redis), Mock(), lambda db: scenarios
    ).advance()
    assert scenarios.replace.await_count == 2
    assert first.status == "failed" and first.error
    assert second.status == "succeeded" and second.completed["a"].result == {"ok": True}


async def test_workflow_domain_error_responses():
    """
    Проверяет преобразование доменных ошибок в HTTP-ответы
    """
    service = AsyncMock(spec=WorkflowService)
    app.dependency_overrides[get_service] = lambda: service
    path = f"/tasks/{uuid4()}"
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            service.submit.side_effect = WorkflowConflict
            assert (await client.put(path, json={"type": "echo", "input": {}})).status_code == 409
            for error, code in [(WorkflowRecordMissing, 404), (StateUnavailable, 503)]:
                service.state.side_effect = error
                assert (await client.get(path)).status_code == code
    finally:
        app.dependency_overrides.pop(get_service)


async def test_publisher_recovers_from_unexpected_error():
    """
    Проверяет восстановление после неожиданной ошибки и доступность проверки состояния
    """
    monitor = LoopHealth()
    recovered = asyncio.Event()
    failed = asyncio.Event()
    resume = asyncio.Event()

    async def operation():
        """
        Имитирует три последовательных сбоя и последующее восстановление
        """
        if monitor.failures < 3:
            if monitor.failures == 2:
                failed.set()
            raise ValueError("Ошибка данных")
        await resume.wait()
        recovered.set()

    publisher = asyncio.create_task(periodically(operation, monitor, interval=0.001))
    app.state.loops = [(publisher, monitor)]
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            await asyncio.wait_for(failed.wait(), 1)
            assert (await client.get("/health")).status_code == 503
            resume.set()
            await asyncio.wait_for(recovered.wait(), 1)
            assert (await client.get("/health")).status_code == 200
    finally:
        publisher.cancel()
        with suppress(asyncio.CancelledError):
            await publisher


@pytest.mark.parametrize(
    "published,missing,changed",
    [(False, True, False), (True, True, True), (True, False, False), (True, False, True)],
)
async def test_step_snapshot(published, missing, changed):
    """
    Проверяет границу транзакции и переходы при потере состояния или смене шага
    """
    open_transaction = False

    @asynccontextmanager
    async def transaction():
        """
        Отмечает время жизни транзакции
        """
        nonlocal open_transaction
        open_transaction = True
        try:
            yield Mock()
        finally:
            open_transaction = False

    scenario = Scenario.model_validate(
        {
            "steps": [
                {"id": "a", "type": "echo", "input": {}},
                {"id": "b", "type": "echo", "input_from": "a"},
            ]
        }
    )
    task_id = uuid4()
    state = ScenarioState(run_id=uuid4(), step="a", task_id=task_id)

    async def read_queue(key):
        """
        Имитирует чтение результата с проверкой отсутствия транзакции
        """
        assert not open_transaction and key == task_id
        return None if missing else TaskState(id=key, status=TaskStatus.SUCCEEDED, result={})

    scenarios = AsyncMock()
    scenarios.claim_pending.return_value = [(scenario, state, published)]
    scenarios.replace.return_value = changed
    tasks = Mock()
    service = WorkflowService(
        Mock(transaction=transaction),
        Mock(state=read_queue),
        lambda db: tasks,
        lambda db: scenarios,
    )
    await service.advance()
    if missing and not published:
        scenarios.replace.assert_not_awaited()
        return
    scenarios.replace.assert_awaited_once_with(task_id, state)
    if missing:
        assert state.status == "failed" and state.error
    if changed and not missing:
        tasks.add_step.assert_called_once()
    else:
        tasks.add_step.assert_not_called()
