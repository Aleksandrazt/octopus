"""
HTTP-интерфейс фоновых задач Workflow
"""

import asyncio
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy.exc import OperationalError

from services.common.config import redis_url
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.errors import http_error
from services.common.health import health_router
from services.common.scheduling import LoopHealth, periodically
from services.common.schemas.task import AcceptedTask, TaskInput, TaskState
from services.common.task_queue import TaskQueueRepository
from services.common.timeouts import verification_timeout
from services.workflow.errors import (
    DecisionConflict,
    StateUnavailable,
    VerificationRejected,
    VerificationUnavailable,
    WorkflowConflict,
    WorkflowRecordMissing,
)
from services.workflow.git_policy import GitMergeVerifier, GitWriteOutcome
from services.workflow.repository import TaskRepository
from services.workflow.requests import RunDecision
from services.workflow.responses import RunResponse
from services.workflow.run_types import PauseReason
from services.workflow.scenario_models import AcceptedRun, Scenario
from services.workflow.scenario_repository import ScenarioRepository
from services.workflow.service import WorkflowService
from services.workflow.verification import QueuedVerification


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Управляет пулом, брокером и задачей публикатора
    """
    engine = DatabaseEngine(database_url())
    try:
        async with Redis.from_url(redis_url(), decode_responses=True) as redis:
            queue = TaskQueueRepository(redis)
            verifier = GitMergeVerifier(QueuedVerification(queue, verification_timeout()))
            service = app.state.service = WorkflowService(
                engine,
                queue,
                TaskRepository,
                ScenarioRepository,
                classifiers={"git_write": GitWriteOutcome()},
                verifiers={PauseReason.MERGE_CONFLICT: verifier},
            )
            loops = []
            for operation in (service.publish, service.advance):
                monitor = LoopHealth()
                loops.append((asyncio.create_task(periodically(operation, monitor)), monitor))
            app.state.loops = loops
            try:
                yield
            finally:
                for loop, _ in loops:
                    loop.cancel()
                await asyncio.gather(*(loop for loop, _ in loops), return_exceptions=True)
    finally:
        await engine.dispose()


app = FastAPI(lifespan=lifespan)


def get_service(request: Request) -> WorkflowService:
    """
    Получает сервис текущего приложения
    """
    return request.app.state.service


Dependency = Annotated[WorkflowService, Depends(get_service)]


@app.exception_handler(WorkflowConflict)
async def conflict(request: Request, exc: WorkflowConflict):
    """
    Возвращает конфликт идентификатора
    """
    return JSONResponse({"detail": "UUID уже занят"}, status_code=409)


@app.exception_handler(DecisionConflict)
async def decision_conflict(request: Request, exc: DecisionConflict):
    """
    Сообщает о несовместимом решении
    """
    return JSONResponse({"detail": "Запуск не ожидает такого решения"}, status_code=409)


@app.exception_handler(WorkflowRecordMissing)
async def missing(request: Request, exc: WorkflowRecordMissing):
    """
    Сообщает об отсутствующей задаче или запуске
    """
    return JSONResponse({"detail": "Запись не найдена"}, status_code=404)


@app.exception_handler(VerificationRejected)
async def verification_rejected(request: Request, exc: VerificationRejected):
    """
    Сообщает, что условие подтверждения ещё не выполнено
    """
    return JSONResponse({"detail": str(exc)}, status_code=409)


@app.exception_handler(VerificationUnavailable)
async def verification_unavailable(request: Request, exc: VerificationUnavailable):
    """
    Возвращает отдельную ошибку проверки с причиной от Worker
    """
    return JSONResponse({"detail": str(exc)}, status_code=503)


@app.exception_handler(StateUnavailable)
async def unavailable(request: Request, exc: StateUnavailable):
    """
    Сообщает о потерянном состоянии опубликованной задачи
    """
    return JSONResponse({"detail": "Состояние задачи недоступно"}, status_code=503)


@app.put("/runs/{run_id}", status_code=202)
@http_error((OperationalError,), 503, "Хранилище запусков недоступно")
async def start_run(run_id: UUID, scenario: Scenario, service: Dependency) -> AcceptedRun:
    """
    Принимает сценарий для исполнения
    """
    return await service.start(run_id, scenario)


@app.get("/runs/{run_id}")
@http_error((OperationalError,), 503, "Хранилище запусков недоступно")
async def read_run(run_id: UUID, service: Dependency) -> RunResponse:
    """
    Возвращает прогресс сценария и результаты завершённых шагов
    """
    return RunResponse.model_validate(await service.read_run(run_id))


@app.put("/runs/{run_id}/decision")
@http_error((OperationalError,), 503, "Хранилище запусков недоступно")
async def decide_run(run_id: UUID, body: RunDecision, service: Dependency) -> RunResponse:
    """
    Принимает решение для приостановленного запуска
    """
    return RunResponse.model_validate(await service.decide(run_id, body.decision))


@app.put("/tasks/{task_id}", status_code=202)
@http_error((OperationalError,), 503, "Хранилище запусков недоступно")
async def submit(task_id: UUID, body: TaskInput, service: Dependency) -> AcceptedTask:
    """
    Принимает задачу для фонового исполнения
    """
    return await service.submit(task_id, body)


@app.get("/tasks/{task_id}", response_model_exclude_unset=True)
@http_error((OperationalError, RedisError), 503, "Хранилище состояния недоступно")
async def state(task_id: UUID, service: Dependency) -> TaskState:
    """
    Возвращает состояние задачи
    """
    return await service.state(task_id)


app.include_router(
    health_router(
        "workflow",
        lambda request: all(
            not loop.done() and monitor.healthy for loop, monitor in request.app.state.loops
        ),
    )
)
