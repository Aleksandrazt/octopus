"""
Сквозная проверка контракта очереди через Gateway запущенного стенда
"""

import os
import time
from uuid import uuid4

import httpx
import pytest


@pytest.mark.skipif(not os.getenv("QUEUE_TEST_GATEWAY_URL"), reason="Требуется стенд очереди")
@pytest.mark.parametrize(("kind", "status"), [("echo", "succeeded"), ("unknown", "failed")])
def test_task_delivery(kind, status):
    """
    Проверяет передачу аргументов, повторную отправку и сохранение исхода
    """
    path = f"/tasks/{uuid4()}"
    arguments = {"text": "привет", "nested": [True, 1, None]}
    body = {"type": kind, "input": arguments}
    with httpx.Client(base_url=os.environ["QUEUE_TEST_GATEWAY_URL"]) as client:
        assert client.put(path, json=body).status_code == 202
        assert client.put(path, json=body).status_code == 202
        changed = {"type": kind, "input": {**arguments, "nested": [1, 1, None]}}
        assert client.put(path, json=changed).status_code == 409
        assert client.put(path, json={"type": "other", "input": {}}).status_code == 409
        deadline = time.monotonic() + 30
        while True:
            state = client.get(path).raise_for_status().json()
            if state["status"] in {"succeeded", "failed"}:
                break
            assert time.monotonic() < deadline, state
            time.sleep(0.2)
    assert state["status"] == status
    if status == "succeeded":
        assert state["result"] == arguments
    else:
        assert state["error"]
