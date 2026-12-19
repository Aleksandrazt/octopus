"""
HTTP-интерфейс фоновых задач Workflow
"""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database
from services.common.errors import http_error
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.queue_contract import WorkerTask
from services.common.scheduling import LoopHealth, periodically
from services.common.schemas.task import AcceptedTask, TaskInput, TaskState
from services.common.task_queue import TaskQueueRepository, connect_redis
from services.common.timeouts import verification_timeout
from services.workflow.errors import (
    DecisionConflict,
    InvalidScenario,
    StateUnavailable,
    VerificationRejected,
    VerificationUnavailable,
    WorkflowConflict,
    WorkflowError,
    WorkflowRecordMissing,
)
from services.workflow.git_policy import GitMergeVerifier, GitWriteOutcome
from services.workflow.pause_policy import pause_policies
from services.workflow.repository import TaskRepository
from services.workflow.requests import RunDecision
from services.workflow.responses import AcceptedRun, RunResponse
from services.workflow.scenario_models import Scenario
from services.workflow.scenario_repository import ScenarioRepository
from services.workflow.service import WorkflowService
from services.workflow.verification import QueuedVerification

# Без текста в ответ попадает сообщение самой ошибки
ERROR_RESPONSES: Final[dict[type[WorkflowError], tuple[HTTPStatus, str | None]]] = {
    InvalidScenario: (HTTPStatus.UNPROCESSABLE_ENTITY, None),
    WorkflowConflict: (HTTPStatus.CONFLICT, "UUID уже занят"),
    DecisionConflict: (HTTPStatus.CONFLICT, "Запуск не ожидает такого решения"),
    WorkflowRecordMissing: (HTTPStatus.NOT_FOUND, "Запись не найдена"),
    VerificationRejected: (HTTPStatus.CONFLICT, None),
    VerificationUnavailable: (HTTPStatus.SERVICE_UNAVAILABLE, None),
    StateUnavailable: (HTTPStatus.SERVICE_UNAVAILABLE, "Состояние задачи недоступно"),
}

storage_unavailable = http_error(
    (OperationalError,), HTTPStatus.SERVICE_UNAVAILABLE, "Хранилище запусков недоступно"
)
state_storage_unavailable = http_error(
    (OperationalError, RedisError), HTTPStatus.SERVICE_UNAVAILABLE, "Хранилище состояния недоступно"
)

type BackgroundOperation = Callable[[], Awaitable[None]]


@dataclass(frozen=True, slots=True)
class WorkflowServices:
    """
    Собранные прикладные сервисы и фоновые операции приложения
    """

    workflow: WorkflowService[AsyncSession]
    operations: tuple[BackgroundOperation, ...]


def build_services(engine: DatabaseEngine, redis: Redis) -> WorkflowServices:
    """
    Создаёт реализации зависимостей и связывает их с прикладными сервисами
    """
    queue = TaskQueueRepository(redis)
    verifier = GitMergeVerifier(QueuedVerification(queue, verification_timeout()))
    workflow = WorkflowService(
        engine,
        queue,
        TaskRepository,
        ScenarioRepository,
        classifiers={WorkerTask.GIT_WRITE: GitWriteOutcome()},
        pause_policies=pause_policies(verifier),
    )
    return WorkflowServices(workflow, (workflow.publish, workflow.advance))


@asynccontextmanager
async def background_loops(
    operations: Sequence[BackgroundOperation],
) -> AsyncIterator[list[tuple[asyncio.Task[None], LoopHealth]]]:
    """
    Запускает периодические операции и останавливает их при выходе
    """
    async with asyncio.TaskGroup() as group:
        loops = []
        for operation in operations:
            monitor = LoopHealth()
            loops.append((group.create_task(periodically(operation, monitor)), monitor))
        try:
            yield loops
        finally:
            for loop, _ in loops:
                loop.cancel()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """
    Управляет пулом, брокером и фоновыми циклами сервиса
    """
    engine = DatabaseEngine(database_url())
    try:
        async with connect_redis() as redis:
            services = build_services(engine, redis)
            app.state.service = services.workflow
            async with background_loops(services.operations) as loops:
                app.state.loops = loops
                yield
    finally:
        await engine.dispose()


app = FastAPI(lifespan=lifespan)


def error_handler(
    status: HTTPStatus, detail: str | None
) -> Callable[[Request, Exception], Awaitable[JSONResponse]]:
    """
    Создаёт обработчик, который переводит прикладную ошибку в HTTP-ответ
    """

    async def respond(request: Request, exc: Exception) -> JSONResponse:
        """
        Возвращает настроенный статус и текст ошибки
        """
        return JSONResponse({"detail": detail or str(exc)}, status_code=status)

    return respond


def register_error_handlers(application: FastAPI) -> None:
    """
    Подключает обработчики всех прикладных ошибок из реестра
    """
    for error, (status, detail) in ERROR_RESPONSES.items():
        application.add_exception_handler(error, error_handler(status, detail))


register_error_handlers(app)


def get_service(request: Request) -> WorkflowService:
    """
    Получает сервис текущего приложения
    """
    return request.app.state.service


Dependency = Annotated[WorkflowService, Depends(get_service)]


@app.put("/runs/{run_id}", status_code=HTTPStatus.ACCEPTED)
@storage_unavailable
async def start_run(run_id: UUID, scenario: Scenario, service: Dependency) -> AcceptedRun:
    """
    Принимает сценарий для исполнения
    """
    return AcceptedRun(run_id=await service.start(run_id, scenario))


@app.get("/runs/{run_id}")
@storage_unavailable
async def read_run(run_id: UUID, service: Dependency) -> RunResponse:
    """
    Возвращает прогресс сценария и результаты шагов
    """
    return RunResponse.model_validate(await service.read_run(run_id))


@app.put("/runs/{run_id}/decision")
@storage_unavailable
async def decide_run(run_id: UUID, body: RunDecision, service: Dependency) -> RunResponse:
    """
    Принимает решение для приостановленного запуска
    """
    return RunResponse.model_validate(await service.decide(run_id, body.decision))


@app.put("/tasks/{task_id}", status_code=HTTPStatus.ACCEPTED)
@storage_unavailable
async def submit(task_id: UUID, body: TaskInput, service: Dependency) -> AcceptedTask:
    """
    Принимает задачу для фонового исполнения
    """
    return AcceptedTask(id=await service.submit(task_id, body))


@app.get("/tasks/{task_id}", response_model_exclude_unset=True)
@state_storage_unavailable
async def state(task_id: UUID, service: Dependency) -> TaskState:
    """
    Возвращает состояние задачи
    """
    return await service.state(task_id)


handle_unavailable_database(app)
install_monitoring(app, "workflow")
app.include_router(
    health_router(
        "workflow",
        lambda request: all(
            not loop.done() and monitor.healthy for loop, monitor in request.app.state.loops
        ),
    )
)
