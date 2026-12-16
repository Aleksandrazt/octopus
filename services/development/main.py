"""
Точка входа в сервис разработки
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service, Status
from services.common.dependencies import state_dependency
from services.common.errors import IntegrationError, integration_error_response
from services.common.health import health_router
from services.common.schemas.response import OperationStatus
from services.common.timeouts import INTEGRATION_REQUEST_SECONDS
from services.development.bitrix_client import BitrixClient
from services.development.bitrix_routes import groups_router as bitrix_groups_router
from services.development.bitrix_routes import router as bitrix_router
from services.development.config import DevelopmentConfig
from services.development.cursor import InvalidProjectCursor
from services.development.db.engine import create_development_engine
from services.development.db.repository import ProjectRepository
from services.development.development_run import WorkflowClient
from services.development.run_service import (
    CommentsNotFoundError,
    DevelopmentRunService,
    ProjectNotFoundError,
)
from services.development.schema.project import (
    CreatedProject,
    CreateProject,
    DeletedProjects,
    ProjectListQuery,
    ProjectPage,
    ReadProject,
    ReplaceBitrixGroups,
    UpdateProject,
)
from services.development.schema.run import DevelopmentRunAccepted, StartDevelopmentRun
from services.development.service import Projects, ProjectService

PROJECT_NOT_FOUND: Final = "Проект не найден"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы и освободить пул соединений при остановке приложения
    """
    config = DevelopmentConfig.from_env()
    engine = create_development_engine()
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Projects.
    repository_factory = cast(Callable[[AsyncSession], Projects], ProjectRepository)
    project_service = app.state.project_service = ProjectService(engine, repository_factory)
    try:
        async with httpx.AsyncClient(
            timeout=INTEGRATION_REQUEST_SECONDS, follow_redirects=False
        ) as client:
            bitrix = app.state.bitrix_client = BitrixClient(client, config.bitrix_webhook_url)
            workflow = WorkflowClient(client, config.workflow_url)
            app.state.development_run_service = DevelopmentRunService(
                project_service, bitrix, workflow
            )
            yield
    finally:
        await engine.dispose()


get_project_service = state_dependency("project_service", ProjectService)
get_development_run_service = state_dependency("development_run_service", DevelopmentRunService)

ProjectServiceDependency = Annotated[ProjectService, Depends(get_project_service)]
DevelopmentRunDependency = Annotated[DevelopmentRunService, Depends(get_development_run_service)]

app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrationError, integration_error_response)
app.include_router(health_router(Service.DEVELOPMENT))
app.include_router(bitrix_router)
app.include_router(bitrix_groups_router)


def project_not_found() -> HTTPException:
    """
    Формирует ответ об отсутствующем проекте
    """
    return HTTPException(HTTPStatus.NOT_FOUND, PROJECT_NOT_FOUND)


@app.put("/development/runs/{run_id}", status_code=HTTPStatus.ACCEPTED)
async def start_development(
    run_id: UUID, body: StartDevelopmentRun, runs: DevelopmentRunDependency
) -> DevelopmentRunAccepted:
    """
    Запускает преднастроенный сценарий разработки по проекту и задаче
    """
    try:
        await runs.start(run_id, body)
    except ProjectNotFoundError:
        raise project_not_found() from None
    except CommentsNotFoundError as exc:
        missing = ", ".join(map(str, exc.missing))
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, f"Комментарии не найдены в задаче: {missing}"
        ) from None
    return DevelopmentRunAccepted(run_id=run_id)


@app.post("/projects", status_code=HTTPStatus.CREATED)
async def create(record: CreateProject, service: ProjectServiceDependency) -> CreatedProject:
    """
    Создать новый проект
    """
    return CreatedProject(id=await service.create(record))


@app.patch("/projects/{project_id}")
async def update(
    project_id: UUID, record: UpdateProject, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Обновить информацию о проекте
    """
    if not await service.update(project_id, record):
        raise project_not_found()
    return OperationStatus(status=Status.OK)


@app.put("/projects/{project_id}/bitrix-groups")
async def replace_bitrix_groups(
    project_id: UUID, body: ReplaceBitrixGroups, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Задать полный набор проектов Битрикс24, которые ведутся в репозитории
    """
    if not await service.replace_bitrix_groups(project_id, body.groups):
        raise project_not_found()
    return OperationStatus(status=Status.OK)


@app.post("/projects/bulk-delete")
async def delete_mass(ids: list[UUID], service: ProjectServiceDependency) -> DeletedProjects:
    """
    Массовое удаление проектов
    """
    return DeletedProjects(deleted=await service.delete_many(ids))


@app.get("/projects/{project_id}")
async def read(project_id: UUID, service: ProjectServiceDependency) -> ReadProject:
    """
    Прочитать проект
    """
    project = await service.get(project_id)
    if project is None:
        raise project_not_found()
    return ReadProject.model_validate(project)


@app.exception_handler(InvalidProjectCursor)
async def invalid_cursor(request: Request, exc: InvalidProjectCursor) -> JSONResponse:
    """
    Возвращает причину отклонения курсора списка проектов
    """
    return JSONResponse(status_code=HTTPStatus.BAD_REQUEST, content={"detail": str(exc)})


@app.get("/projects")
async def get_list(
    query: Annotated[ProjectListQuery, Query()], service: ProjectServiceDependency
) -> ProjectPage:
    """
    Получить страницу проектов с фильтрами и сортировкой
    """
    page = await service.fetch_page(query)
    return ProjectPage(
        items=[ReadProject.model_validate(project) for project in page.items],
        next_cursor=page.next_cursor,
    )
