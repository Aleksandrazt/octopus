"""
Подключение к брокеру и сквозная проверка контракта очереди через Gateway стенда
"""

import os
import time
from uuid import uuid4

import httpx
import pytest

from services.common.task_queue import connect_redis

STAND_REQUIRED = pytest.mark.skipif(
    not os.getenv("QUEUE_TEST_GATEWAY_URL"), reason="Требуется стенд очереди"
)


@STAND_REQUIRED
def test_task_delivery():
    """
    Проверяет передачу аргументов, повторную отправку и сохранение исхода
    """
    path = f"/tasks/{uuid4()}"
    arguments = {"text": "привет", "nested": [True, 1, None]}
    body = {"type": "echo", "input": arguments}
    with httpx.Client(base_url=os.environ["QUEUE_TEST_GATEWAY_URL"]) as client:
        assert client.put(path, json=body).status_code == 202
        assert client.put(path, json=body).status_code == 202
        changed = {"type": "echo", "input": {**arguments, "nested": [1, 1, None]}}
        assert client.put(path, json=changed).status_code == 409
        assert client.put(path, json={"type": "git_status", "input": {}}).status_code == 409
        deadline = time.monotonic() + 30
        while True:
            state = client.get(path).raise_for_status().json()
            if state["status"] in {"succeeded", "failed"}:
                break
            assert time.monotonic() < deadline, state
            time.sleep(0.2)
    assert state["status"] == "succeeded"
    assert state["result"] == arguments


@STAND_REQUIRED
def test_unknown_task_type_is_rejected():
    """
    Команду, которую Worker не исполняет, Workflow отклоняет до постановки в очередь
    """
    with httpx.Client(base_url=os.environ["QUEUE_TEST_GATEWAY_URL"]) as client:
        response = client.put(f"/tasks/{uuid4()}", json={"type": "unknown", "input": {}})
    assert response.status_code == 422


@pytest.mark.parametrize(
    ("url", "env", "password"),
    [
        ("redis://redis:6379/0", {"REDIS_PASSWORD": "from-env"}, "from-env"),
        ("redis://redis:6379/0", {"REDIS_PASSWORD_FILE": "{file}"}, "from-file"),
        ("redis://:in-url@redis:6379/0", {"REDIS_PASSWORD": "from-env"}, "in-url"),
        ("redis://redis:6379/0", {}, None),
    ],
)
def test_connect_redis_authenticates_with_secret(monkeypatch, tmp_path, url, env, password):
    """
    Клиент брокера берёт пароль из секрета, а без секрета подключается без аутентификации
    """
    secret = tmp_path / "redis_password"
    secret.write_text("from-file\n", encoding="utf-8")
    monkeypatch.setenv("REDIS_URL", url)
    for name in ("REDIS_PASSWORD", "REDIS_PASSWORD_FILE"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value.format(file=secret))

    client = connect_redis()

    assert client.connection_pool.connection_kwargs.get("password") == password
