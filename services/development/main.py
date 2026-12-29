"""
Точка входа в сервис разработки
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Final, cast
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, FastAPI
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.dependencies import state_dependency
from services.common.errors import (
    IntegrationError,
    bad_request_response,
    integration_error_response,
)
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import not_found, ok
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.secrets import EnvSecrets, SecretSource, credentials_or_env
from services.common.timeouts import INTEGRATION_REQUEST_SECONDS
from services.development.bitrix_client import BitrixClient
from services.development.bitrix_routes import files_router as bitrix_files_router
from services.development.bitrix_routes import groups_router as bitrix_groups_router
from services.development.bitrix_routes import plan_router as bitrix_plan_router
from services.development.bitrix_routes import router as bitrix_router
from services.development.bitrix_service import BitrixService
from services.development.config import BITRIX_WEBHOOK_SECRET, WEBHOOK_VARIABLE, DevelopmentConfig
from services.development.contracts import TaskDays, TaskMarks
from services.development.db.engine import create_development_engine
from services.development.db.repository import ProjectRepository
from services.development.db.task_days import TaskDayRepository
from services.development.db.task_marks import TaskMarkRepository
from services.development.schema.project import (
    CreateProject,
    ProjectListQuery,
    ProjectPage,
    ReadProject,
    ReplaceBitrixGroups,
    UpdateProject,
)
from services.development.service import Projects, ProjectService
from services.development.task_day_routes import router as task_days_router
from services.development.task_days import TaskDayService
from services.development.task_mark_routes import router as task_marks_router
from services.development.task_marks import TaskMarkService

PROJECT_NOT_FOUND: Final = "Проект не найден"
PROJECTS_PREFIX: Final = "/projects"
PROJECTS_TAG: Final = "Projects"


def webhook_source(client: httpx.AsyncClient, config: DevelopmentConfig) -> SecretSource:
    """
    Источник вебхука: запись Credentials, а без неё или без связи — переменная окружения
    """
    environment = EnvSecrets({BITRIX_WEBHOOK_SECRET: WEBHOOK_VARIABLE})
    return credentials_or_env(client, config.credentials_url, config.credentials_token, environment)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы и освободить пул соединений при остановке приложения
    """
    config = DevelopmentConfig.from_env()
    engine = create_development_engine()
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Projects.
    repository_factory = cast(Callable[[AsyncSession], Projects], ProjectRepository)
    app.state.project_service = ProjectService(engine, repository_factory)
    app.state.task_mark_service = TaskMarkService(
        engine, cast(Callable[[AsyncSession], TaskMarks], TaskMarkRepository)
    )
    app.state.task_day_service = TaskDayService(
        engine, cast(Callable[[AsyncSession], TaskDays], TaskDayRepository)
    )
    try:
        async with httpx.AsyncClient(
            timeout=INTEGRATION_REQUEST_SECONDS, follow_redirects=False
        ) as client:
            app.state.bitrix_service = BitrixService(
                BitrixClient(client, webhook_source(client, config))
            )
            yield
    finally:
        await engine.dispose()


get_project_service = state_dependency("project_service", ProjectService)

ProjectServiceDependency = Annotated[ProjectService, Depends(get_project_service)]

projects = APIRouter(prefix=PROJECTS_PREFIX, tags=[PROJECTS_TAG])


@projects.put("/{project_id}/bitrix-groups")
async def replace_bitrix_groups(
    project_id: UUID, body: ReplaceBitrixGroups, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Задать полный набор проектов Битрикс24, которые ведутся в репозитории
    """
    if not await service.replace_bitrix_groups(project_id, body.groups):
        raise not_found(PROJECT_NOT_FOUND)
    return ok()


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrationError, integration_error_response)
app.add_exception_handler(InvalidCursor, bad_request_response)
install_monitoring(app, Service.DEVELOPMENT)
app.include_router(health_router(Service.DEVELOPMENT))
app.include_router(bitrix_router)
app.include_router(bitrix_groups_router)
app.include_router(bitrix_plan_router)
app.include_router(bitrix_files_router)
app.include_router(task_marks_router)
app.include_router(task_days_router)
app.include_router(projects)
app.include_router(
    crud_router(
        PROJECTS_PREFIX,
        PROJECTS_TAG,
        get_project_service,
        CrudSchemas(CreateProject, UpdateProject, ProjectListQuery, ReadProject, ProjectPage),
        PROJECT_NOT_FOUND,
        id_name="project_id",
    )
)
