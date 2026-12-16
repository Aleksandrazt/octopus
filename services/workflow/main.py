"""
HTTP-интерфейс фоновых задач Workflow
"""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, Query, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.config import redis_url
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.errors import http_error
from services.common.health import health_router
from services.common.queue_contract import WorkerTask
from services.common.scheduling import LoopHealth, periodically
from services.common.schemas.task import AcceptedTask, TaskInput, TaskState
from services.common.task_queue import TaskQueueRepository
from services.common.timeouts import verification_timeout
from services.workflow.config import NOTIFICATION_HTTP_TIMEOUT, WorkflowConfig
from services.workflow.development_contract import DEVELOPMENT_CATEGORY, HistoryFilter
from services.workflow.development_policy import DevelopmentCategory
from services.workflow.development_repository import DevelopmentRepository
from services.workflow.development_service import DevelopmentRunService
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
from services.workflow.notification_repository import NotificationRepository
from services.workflow.notifications import NotificationPublisher
from services.workflow.pause_policy import pause_policies
from services.workflow.repository import TaskRepository
from services.workflow.requests import CompletionRequest, ReviewRequest, RunDecision
from services.workflow.responses import (
    AcceptedRun,
    CompletionDescription,
    RunResponse,
    RunSummary,
)
from services.workflow.run_types import RunStatus
from services.workflow.scenario_models import Scenario
from services.workflow.scenario_repository import ScenarioRepository
from services.workflow.service import WorkflowService
from services.workflow.verification import QueuedVerification

DEFAULT_HISTORY_LIMIT: Final = 20
MAX_HISTORY_LIMIT: Final = 100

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
    development: DevelopmentRunService[AsyncSession]
    operations: tuple[BackgroundOperation, ...]


def build_services(
    engine: DatabaseEngine, redis: Redis, http: httpx.AsyncClient, config: WorkflowConfig
) -> WorkflowServices:
    """
    Создаёт реализации зависимостей и связывает их с прикладными сервисами
    """
    queue = TaskQueueRepository(redis)
    verifier = GitMergeVerifier(QueuedVerification(queue, verification_timeout()))
    outbox = NotificationRepository if config.notifications_url else None
    workflow = WorkflowService(
        engine,
        queue,
        TaskRepository,
        ScenarioRepository,
        classifiers={WorkerTask.GIT_WRITE: GitWriteOutcome()},
        pause_policies=pause_policies(verifier),
        category_policies={DEVELOPMENT_CATEGORY: DevelopmentCategory(outbox)},
    )
    development = DevelopmentRunService(
        engine, ScenarioRepository, workflow, DevelopmentRepository, DevelopmentRepository
    )
    operations: list[BackgroundOperation] = [workflow.publish, workflow.advance]
    if config.notifications_url:
        publisher = NotificationPublisher(
            engine, NotificationRepository, http, config.notifications_url
        )
        operations.append(publisher.publish)
    return WorkflowServices(workflow, development, tuple(operations))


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
    config = WorkflowConfig.from_env()
    engine = DatabaseEngine(database_url())
    try:
        async with (
            Redis.from_url(redis_url(), decode_responses=True) as redis,
            httpx.AsyncClient(timeout=NOTIFICATION_HTTP_TIMEOUT) as http,
        ):
            services = build_services(engine, redis, http, config)
            app.state.service = services.workflow
            app.state.development = services.development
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


def get_development(request: Request) -> DevelopmentRunService:
    """
    Получает сервис сценариев разработки
    """
    return request.app.state.development


DevelopmentDependency = Annotated[DevelopmentRunService, Depends(get_development)]


@app.put("/runs/{run_id}", status_code=HTTPStatus.ACCEPTED)
@storage_unavailable
async def start_run(run_id: UUID, scenario: Scenario, service: Dependency) -> AcceptedRun:
    """
    Принимает сценарий для исполнения
    """
    return AcceptedRun(run_id=await service.start(run_id, scenario))


@app.get("/runs/{run_id}")
@storage_unavailable
async def read_run(run_id: UUID, development: DevelopmentDependency) -> RunResponse:
    """
    Возвращает прогресс сценария, результаты шагов и задачу Битрикс24 запуска разработки
    """
    state, subject = await development.read_run(run_id)
    response = RunResponse.model_validate(state)
    if subject is None:
        return response
    return response.model_copy(update=asdict(subject))


@app.get("/development/runs")
@storage_unavailable
async def development_history(
    service: DevelopmentDependency,
    limit: Annotated[int, Query(ge=1, le=MAX_HISTORY_LIMIT)] = DEFAULT_HISTORY_LIMIT,
    offset: Annotated[int, Query(ge=0)] = 0,
    project_id: UUID | None = None,
    bitrix_task_id: Annotated[int | None, Query(gt=0)] = None,
    status: Annotated[list[RunStatus] | None, Query()] = None,
) -> list[RunSummary]:
    """
    Возвращает журнал запусков разработки, новые сверху, с отбором по проекту, задаче и состоянию
    """
    filters = HistoryFilter(project_id, bitrix_task_id, frozenset(status or ()))
    return [
        RunSummary.model_validate(row, from_attributes=True)
        for row in await service.development_history(limit, offset, filters)
    ]


@app.post("/development/runs/{run_id}/completion")
@storage_unavailable
async def describe_completion(
    run_id: UUID, body: CompletionRequest, service: DevelopmentDependency
) -> CompletionDescription:
    """
    Возвращает описание для закрытия задачи с указанной ссылкой PR/MR
    """
    description = await service.completion_description(run_id, str(body.pull_request_url))
    return CompletionDescription(description=description)


@app.put("/development/runs/{run_id}/review/{request_id}", status_code=HTTPStatus.ACCEPTED)
@storage_unavailable
async def request_review(
    run_id: UUID, request_id: UUID, body: ReviewRequest, service: DevelopmentDependency
) -> AcceptedTask:
    """
    Запускает повторное ревью с необязательным исправлением по замечаниям
    """
    return AcceptedTask(id=await service.request_review(run_id, request_id, body.feedback))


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


app.include_router(
    health_router(
        "workflow",
        lambda request: all(
            not loop.done() and monitor.healthy for loop, monitor in request.app.state.loops
        ),
    )
)
