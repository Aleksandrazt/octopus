"""
Проверки контрактов и исполнения линейных сценариев
"""

import os
import time
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from services.common.schemas.task import TaskState
from services.workflow.git_policy import GitWriteOutcome
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Scenario, StepOutcome


@pytest.mark.parametrize(
    "last",
    [
        {"id": "first", "input": {}},
        {"id": "second"},
        {"id": "second", "input": None},
        {"id": "second", "input_from": "later"},
        {"id": "second", "input": {}, "input_from": "first"},
    ],
)
def test_invalid_step(last):
    """
    Отклоняет неоднозначные аргументы, повтор имени и ссылки вперёд
    """
    with pytest.raises(ValidationError):
        Scenario.model_validate(
            {"steps": [{"id": "first", "type": "echo", "input": {}}, {"type": "echo", **last}]}
        )


def test_scalar_result_fails_before_scheduling():
    """
    Завершает сценарий при попытке передать скаляр в аргументы команды
    """
    scenario = Scenario.model_validate(
        {
            "steps": [
                {"type": "echo", "id": "a", "input": {}},
                {"type": "echo", "id": "b", "input_from": "a"},
            ]
        }
    )
    state = ScenarioState(
        run_id=uuid4(),
        step="b",
        step_index=1,
        task_id=uuid4(),
        completed={"a": StepOutcome(task_id=uuid4(), result=7)},
    )
    assert state.schedule(scenario) is None
    assert state.status == "failed" and state.step == "b" and state.task_id is None


def test_merge_conflict_without_handler_fails():
    """
    Останавливает основной сценарий при конфликте слияния без обработчика ошибки
    """
    scenario = Scenario.model_validate(
        {
            "steps": [
                {"id": "merge", "type": "git_write", "input": {"action": "merge"}},
                {"id": "next", "type": "echo", "input": {}},
            ]
        }
    )
    task_id = uuid4()
    state = ScenarioState(run_id=uuid4(), step="merge", task_id=task_id)
    outcome = TaskState(
        id=task_id, status="succeeded", result={"action": "merge", "outcome": "conflict"}
    )
    failure = GitWriteOutcome().classify({"action": "merge"}, outcome)
    assert state.advance(scenario, outcome, failure) is None
    assert state.status == "failed" and state.error == "Конфликт слияния Git"
    assert state.step == "merge" and state.completed == {}


@pytest.mark.skipif(not os.getenv("QUEUE_TEST_GATEWAY_URL"), reason="Требуется стенд очереди")
@pytest.mark.parametrize("first_type", ["echo", "unknown"])
def test_linear_run(first_type):
    """
    Проверяет передачу результата, независимый ввод и остановку при ошибке
    """
    run_id = str(uuid4())
    args = {"text": "привет", "nested": [True, None]}
    definition = {
        "steps": [
            {"id": "a", "type": first_type, "input": args},
            {"id": "b", "type": "echo", "input": {"other": 1}},
            {"id": "c", "type": "echo", "input_from": "a"},
        ]
    }
    with httpx.Client(base_url=os.environ["QUEUE_TEST_GATEWAY_URL"]) as client:
        path = f"/runs/{run_id}"
        response = client.put(path, json=definition)
        assert response.status_code == 202 and response.json() == {"run_id": run_id}
        assert client.put(path, json={"steps": definition["steps"][:1]}).status_code == 409
        deadline = time.monotonic() + 30
        while True:
            state = client.get(path).raise_for_status().json()
            if state["status"] != "running":
                break
            assert time.monotonic() < deadline, state
            time.sleep(0.2)
        if first_type == "unknown":
            assert state["status"] == "failed" and state["step"] == "a" and state["error"]
            assert state["completed"] == {}
        else:
            assert state["status"] == "succeeded"
            done = state["completed"]
            assert done["a"]["result"] == done["c"]["result"] == args
            assert done["b"]["result"] == {"other": 1}
            assert len({item["task_id"] for item in done.values()}) == 3
        assert client.put(path, json=definition).status_code == 202
        assert client.get(path).json() == state
