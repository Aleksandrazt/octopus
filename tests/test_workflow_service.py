"""
Проверки операций Workflow и восстановления фонового публикатора
"""

import asyncio
from contextlib import asynccontextmanager, suppress
from dataclasses import fields
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest

from services.common.constant.enums import TaskStatus
from services.common.scheduling import LoopHealth, periodically
from services.common.schemas.task import TaskState
from services.common.task_queue import TaskQueueRepository
from services.workflow.errors import (
    DecisionConflict,
    StateUnavailable,
    VerificationRejected,
    VerificationUnavailable,
    WorkflowConflict,
    WorkflowRecordMissing,
)
from services.workflow.git_policy import GitMergeVerifier, GitWriteOutcome
from services.workflow.main import app, get_service
from services.workflow.progress import StoredProgress
from services.workflow.responses import RunResponse
from services.workflow.run_types import PauseReason, RunStatus
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Scenario
from services.workflow.service import WorkflowService
from services.workflow.verification import QueuedVerification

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
    scenario = Scenario.model_validate(
        {
            "steps": [
                {"id": "first", "type": "echo", "input": {}},
                {"id": "next", "type": "echo", "input_from": "first"},
            ]
        }
    )
    state = StoredProgress.model_validate(snapshot).to_domain(scenario)
    snapshot["step_index"] = 1
    assert StoredProgress.model_validate(state).model_dump(mode="json") == snapshot
    assert RunResponse.model_validate(state).model_dump(mode="json") == snapshot
    assert {field.name for field in fields(ScenarioState)} == set(StoredProgress.model_fields)
    assert set(RunResponse.model_fields) == set(StoredProgress.model_fields) - {"review_command"}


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


async def test_merge_conflict_schedules_handler_once_across_restart():
    """
    Восстанавливает снимок после перезапуска и отклоняет повтор конфликтного перехода
    """
    scenario = Scenario.model_validate(
        {
            "steps": [
                {
                    "id": "merge",
                    "type": "git_write",
                    "input": {"action": "merge"},
                    "on_error": {"id": "inspect", "type": "git_merge_state", "input": {}},
                },
                {"id": "normal", "type": "echo", "input_from": "merge"},
            ]
        }
    )
    merge_id = uuid4()
    initial = ScenarioState(run_id=uuid4(), step="merge", task_id=merge_id)
    initial_snapshot = StoredProgress.model_validate(initial).model_dump(mode="json")
    stored = initial_snapshot

    async def replace(expected, state, *, expected_status=RunStatus.RUNNING):
        """
        Сохраняет снимок только для назначенной команды
        """
        nonlocal stored
        if stored["task_id"] != str(expected) or stored["status"] != expected_status:
            return False
        stored = StoredProgress.model_validate(state).model_dump(mode="json")
        return True

    scenarios = AsyncMock()
    scenarios.replace.side_effect = replace
    engine = Mock(transaction=Mock(return_value=AsyncMock()))
    tasks = Mock()
    queue = AsyncMock()
    queue.state.return_value = TaskState(
        id=merge_id, status=TaskStatus.SUCCEEDED, result={"action": "merge", "outcome": "conflict"}
    )
    scenarios.claim_pending.return_value = [(scenario, initial, True)]
    classifiers = {"git_write": GitWriteOutcome()}
    await WorkflowService(
        engine, queue, lambda db: tasks, lambda db: scenarios, classifiers
    ).advance()
    handler, run_id, step = tasks.add_step.call_args.args
    assert (handler.type, run_id, step) == ("git_merge_state", initial.run_id, "inspect")
    assert stored["status"] == "running" and stored["error"] == "Конфликт слияния Git"

    restarted = WorkflowService(engine, queue, lambda db: tasks, lambda db: scenarios, classifiers)
    stale = StoredProgress.model_validate(initial_snapshot).to_domain(scenario)
    restored = StoredProgress.model_validate(stored).to_domain(scenario)
    scenarios.claim_pending.return_value = [(scenario, stale, True), (scenario, restored, True)]
    queue.state.side_effect = [
        queue.state.return_value,
        TaskState(id=handler.id, status=TaskStatus.SUCCEEDED, result={"conflicts": ["file.txt"]}),
    ]
    await restarted.advance()

    tasks.add_step.assert_called_once()
    assert stored["status"] == "recovered" and stored["error"] == "Конфликт слияния Git"
    assert stored["completed"] == {
        "inspect": {"task_id": str(handler.id), "result": {"conflicts": ["file.txt"]}}
    }


@pytest.mark.parametrize(
    "decision", ["cancel", "resolved", "missing_evidence", "concurrent_cancel"]
)
async def test_decision_after_restoring_pause(decision):
    """
    Сохраняет диагностику при паузе и принимает только одно решение после восстановления
    """
    scenario = Scenario.model_validate(
        {
            "steps": [
                {
                    "id": "merge",
                    "type": "git_write",
                    "input": {"action": "merge"},
                    "on_error": {
                        "id": "inspect",
                        "type": "git_merge_state",
                        "input": {},
                        "on_cancel": {"id": "abort", "type": "git_write", "input": {}},
                    },
                }
            ]
        }
    )
    merge_id = uuid4()
    state = ScenarioState(run_id=uuid4(), step="merge", task_id=merge_id)
    merge_outcome = TaskState(
        id=merge_id,
        status="succeeded",
        result={
            "action": "merge",
            "outcome": "conflict",
            "merge": {
                "project_id": str(uuid4()),
                "source_branch": "source",
                "target_branch": "target",
                "source_commit": "a" * 40,
                "target_commit": "b" * 40,
            },
        },
    )
    classifier = GitWriteOutcome()
    if decision == "missing_evidence":
        merge_outcome = TaskState(id=merge_id, status="failed", error="Истекло время ожидания Git")
    failure = classifier.classify({"action": "merge"}, merge_outcome)
    diagnose = state.advance(scenario, merge_outcome, failure)
    assert diagnose is not None
    assert (
        state.advance(
            scenario,
            TaskState(id=diagnose.id, status="succeeded", result={"conflicts": ["file.txt"]}),
        )
        is None
    )
    assert state.status == RunStatus.WAITING_FOR_INPUT
    stored = StoredProgress.model_validate(state).model_dump(mode="json")

    async def snapshot(run_id):
        """
        Восстанавливает снимок при каждом запросе решения
        """
        assert run_id == state.run_id
        return scenario, StoredProgress.model_validate(stored).to_domain(scenario)

    async def replace(expected, updated, *, expected_status):
        """
        Записывает новое состояние после проверки ожидавшей команды
        """
        nonlocal stored
        if stored["status"] != expected_status or stored["task_id"] != str(expected):
            return False
        stored = StoredProgress.model_validate(updated).model_dump(mode="json")
        return True

    async def get(run_id):
        """
        Возвращает состояние, записанное конкурирующим решением
        """
        return (await snapshot(run_id))[1]

    tasks = Mock()
    runs = Mock(snapshot=snapshot, replace=replace, get=get)
    open_transaction = False

    @asynccontextmanager
    async def transaction():
        """
        Отмечает транзакцию, чтобы обнаружить сетевой вызов под блокировкой
        """
        nonlocal open_transaction
        open_transaction = True
        try:
            yield Mock()
        finally:
            open_transaction = False

    async def queue_result(task_id):
        """
        Имитирует ответы Worker через Redis и проверяет границу транзакции
        """
        assert not open_transaction
        if decision == "concurrent_cancel":
            await service.decide(state.run_id, "cancel")
            return TaskState(id=task_id, status="succeeded", result={"verified": True})
        return TaskState(id=task_id, status=next_status, result=next_result, error=next_error)

    queue = Mock(enqueue=AsyncMock(), state=queue_result)
    verifier = GitMergeVerifier(QueuedVerification(queue, 1))
    service = WorkflowService(
        Mock(transaction=transaction),
        queue,
        lambda db: tasks,
        lambda db: runs,
        {"git_write": classifier},
        {PauseReason.MERGE_CONFLICT: verifier},
    )
    if decision == "missing_evidence":
        assert stored["pause"] == "merge_conflict"
        with pytest.raises(VerificationUnavailable, match="данные исходного слияния"):
            await service.decide(state.run_id, "resolved")
        # Старые снимки также не пропускают проверку независимо от текста ошибки
        stored.pop("pause")
        with pytest.raises(VerificationUnavailable, match="данные исходного слияния"):
            await service.decide(state.run_id, "resolved")
        queue.enqueue.assert_not_awaited()
        assert stored["status"] == "waiting_for_input"
        return

    if decision == "concurrent_cancel":
        with pytest.raises(DecisionConflict):
            await service.decide(state.run_id, "resolved")
        assert stored["decision"] == "cancel"
        tasks.add_step.assert_called_once()
        return

    if decision == "resolved":
        next_status, next_result, next_error = "failed", None, "Проект не найден"
        with pytest.raises(VerificationUnavailable, match="Проект не найден"):
            await service.decide(state.run_id, decision)
        next_status, next_result, next_error = "succeeded", {"verified": False}, None
        with pytest.raises(VerificationRejected):
            await service.decide(state.run_id, decision)
        assert stored["status"] == "waiting_for_input"
        next_result = {"verified": True}
    accepted = await service.decide(state.run_id, decision)
    assert await service.decide(state.run_id, decision) == accepted
    with pytest.raises(DecisionConflict):
        await service.decide(state.run_id, "resolved" if decision == "cancel" else "cancel")
    assert accepted.completed["inspect"].result == {"conflicts": ["file.txt"]}
    if decision == "cancel":
        tasks.add_step.assert_called_once()
        task, run_id, step = tasks.add_step.call_args.args
        assert (accepted.task_id, run_id, step) == (task.id, state.run_id, "abort")
        accepted.advance(scenario, TaskState(id=task.id, status="succeeded", result={}))
        assert accepted.status == "cancelled"
    else:
        tasks.add_step.assert_not_called()
        assert accepted.status == "recovered"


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
    scenarios.replace.assert_awaited_once_with(task_id, state, expected_status=RunStatus.RUNNING)
    if missing:
        assert state.status == "failed" and state.error
    if changed and not missing:
        tasks.add_step.assert_called_once()
    else:
        tasks.add_step.assert_not_called()
