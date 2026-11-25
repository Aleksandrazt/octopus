"""
Проверки операций Workflow и восстановления фонового публикатора
"""

import asyncio
from contextlib import suppress
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest

from services.common.scheduling import LoopHealth, periodically
from services.workflow.main import app, get_service
from services.workflow.service import WorkflowService

pytestmark = pytest.mark.anyio


async def test_workflow_with_injected_storage():
    """
    Проверяет регистрацию и чтение задачи без соединений с хранилищами
    """
    runs, queue = AsyncMock(), AsyncMock()
    app.dependency_overrides[get_service] = lambda: WorkflowService(runs, queue)
    path = f"/tasks/{uuid4()}"
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            runs.save.return_value = False
            assert (await client.put(path, json={"type": "echo", "input": {}})).status_code == 409
            queue.state.return_value = {}
            runs.published.return_value = False
            assert (await client.get(path)).json()["status"] == "queued"
            runs.published.return_value = None
            assert (await client.get(path)).status_code == 404
            runs.published.return_value = True
            assert (await client.get(path)).status_code == 503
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

    @periodically(interval=0.001)
    async def operation():
        """
        Имитирует один сбой и последующее восстановление
        """
        if not failed.is_set():
            failed.set()
            raise ValueError("Ошибка данных")
        await resume.wait()
        recovered.set()

    publisher = asyncio.create_task(operation(monitor=monitor))
    app.state.monitor = monitor
    app.state.publisher = publisher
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
