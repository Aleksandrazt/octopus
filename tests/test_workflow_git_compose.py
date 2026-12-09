"""
Сквозная проверка решений о конфликте Git на отдельном стенде Compose
"""

import os
import subprocess
import time
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

pytestmark = pytest.mark.skipif(
    not os.getenv("WORKFLOW_GIT_FIXTURE"), reason="Требуется временный Git-репозиторий стенда"
)


def wait_for(client, path, expected):
    """
    Опрашивает запуск до ожидаемого перехода
    """
    deadline = time.monotonic() + 30
    while True:
        response = client.get(path)
        if response.status_code == 200:
            state = response.json()
            if state["status"] == expected:
                return state
            assert state["status"] == "running", (
                f"{path} ожидал {expected}, получен {state['status']} "
                f"на шаге {state['step']}: {state.get('error')}"
            )
        else:
            assert response.status_code in {502, 503, 504}, response.text
        assert time.monotonic() < deadline, response.text
        time.sleep(0.2)


def test_merge_decisions_through_gateway():
    """
    Проверяет паузу после реального конфликта, отмену и подтверждение ручного коммита
    """
    with httpx.Client(base_url=os.environ["QUEUE_TEST_GATEWAY_URL"], timeout=15) as client:
        project_id = (
            client.post(
                "/projects", json={"name": "Workflow smoke", "local_path": "/test-repository"}
            )
            .raise_for_status()
            .json()["id"]
        )
        git_input = {"project_id": project_id, "confirmed": True}
        definition = {
            "steps": [
                {
                    "id": "merge",
                    "type": "git_write",
                    "input": {
                        **git_input,
                        "action": "merge",
                        "branch": "test-source",
                        "expected_branch": "test-target",
                    },
                    "on_error": {
                        "id": "inspect",
                        "type": "git_merge_state",
                        "input": {"project_id": project_id},
                        "on_cancel": {
                            "id": "abort",
                            "type": "git_write",
                            "input": {**git_input, "action": "merge_abort"},
                        },
                    },
                },
                {"id": "normal", "type": "echo", "input": {}},
            ]
        }
        path = f"/runs/{uuid4()}"
        client.put(path, json=definition).raise_for_status()
        paused = wait_for(client, path, "waiting_for_input")
        assert paused["completed"]["inspect"]["result"]["conflicts"] == ["example.txt"]
        assert paused["merge"]["target_branch"] == "test-target"
        page = client.get(f"/workflow{path}").raise_for_status()
        assert "Проверить завершение" in page.text
        assert client.put(f"{path}/decision", json={"decision": "resolved"}).status_code == 409
        assert client.get(path).raise_for_status().json() == paused

        subprocess.run(["docker", "compose", "restart", "workflow"], check=True)
        assert wait_for(client, path, "waiting_for_input") == paused
        accepted = client.put(f"{path}/decision", json={"decision": "cancel"}).raise_for_status()
        repeated = client.put(f"{path}/decision", json={"decision": "cancel"}).raise_for_status()
        assert accepted.json()["task_id"] == repeated.json()["task_id"]
        cancelled = wait_for(client, path, "cancelled")
        assert cancelled["completed"]["abort"]["result"]["outcome"] == "completed"

        path = f"/runs/{uuid4()}"
        client.put(path, json=definition).raise_for_status()
        wait_for(client, path, "waiting_for_input")
        fixture = Path(os.environ["WORKFLOW_GIT_FIXTURE"]).resolve().as_posix()
        git = ["git", "-c", f"safe.directory={fixture}", "-C", fixture]
        subprocess.run([*git, "checkout", "--ours", "example.txt"], check=True)
        subprocess.run([*git, "add", "example.txt"], check=True)
        subprocess.run([*git, "commit", "-m", "Resolve fixture merge"], check=True)
        resolved = client.put(f"{path}/decision", json={"decision": "resolved"}).raise_for_status()
        assert resolved.json()["status"] == "recovered"
        assert list(resolved.json()["completed"]) == ["inspect"]
        repeated = client.put(f"{path}/decision", json={"decision": "resolved"}).raise_for_status()
        assert repeated.json() == resolved.json()
