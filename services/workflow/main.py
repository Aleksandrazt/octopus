"""
HTTP-интерфейс фоновых задач Workflow
"""

import asyncio
from contextlib import asynccontextmanager, suppress
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Request
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy.exc import OperationalError

from services.common.config import database_url, redis_url
from services.common.db.engine import DatabaseEngine
from services.common.errors import http_error
from services.common.health import health_router
from services.common.scheduling import LoopHealth
from services.common.schemas.task import AcceptedTask, TaskInput, TaskState
from services.common.task_queue import TaskQueueRepository
from services.workflow.queue import publish
from services.workflow.repository import RunRepository
from services.workflow.service import StateUnavailable, TaskConflict, TaskMissing, WorkflowService


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Управляет пулом, брокером и задачей публикатора
    """
    engine = DatabaseEngine(database_url())
    try:
        async with Redis.from_url(redis_url(), decode_responses=True) as redis:
            runs = RunRepository(engine)
            queue = TaskQueueRepository(redis)
            app.state.service = WorkflowService(runs, queue)
            monitor = app.state.monitor = LoopHealth()
            publisher = app.state.publisher = asyncio.create_task(
                publish(runs, queue, monitor=monitor)
            )
            try:
                yield
            finally:
                publisher.cancel()
                with suppress(asyncio.CancelledError):
                    await publisher
    finally:
        await engine.dispose()


app = FastAPI(lifespan=lifespan)


def get_service(request: Request) -> WorkflowService:
    """
    Получает сервис текущего приложения
    """
    return request.app.state.service


Dependency = Annotated[WorkflowService, Depends(get_service)]


@app.put("/tasks/{task_id}", status_code=202)
@http_error((OperationalError,), 503, "Хранилище запусков недоступно")
@http_error((TaskConflict,), 409, "UUID уже занят другой задачей")
async def submit(task_id: UUID, body: TaskInput, service: Dependency) -> AcceptedTask:
    """
    Принимает задачу для фонового исполнения
    """
    return await service.submit(task_id, body)


@app.get("/tasks/{task_id}", response_model_exclude_unset=True)
@http_error((OperationalError, RedisError, StateUnavailable), 503, "Хранилище состояния недоступно")
@http_error((TaskMissing,), 404, "Задача не найдена")
async def state(task_id: UUID, service: Dependency) -> TaskState:
    """
    Возвращает состояние задачи
    """
    return await service.state(task_id)


app.include_router(
    health_router(
        "workflow",
        lambda request: not request.app.state.publisher.done()
        and request.app.state.monitor.healthy,
    )
)
