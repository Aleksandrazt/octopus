"""
Точка входа в сервис разработки
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from typing import Annotated, cast
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Status
from services.common.health import health_router
from services.common.schemas.response import OperationStatus
from services.common.timeouts import INTEGRATION_REQUEST_SECONDS
from services.development.bitrix_client import BitrixClient, BitrixError
from services.development.bitrix_routes import router as bitrix_router
from services.development.config import DevelopmentConfig
from services.development.cursor import InvalidProjectCursor
from services.development.db.engine import create_development_engine
from services.development.db.repository import ProjectRepository
from services.development.development_run import (
    RunRegistrationError,
    WorkflowClient,
    development_scenario,
)
from services.development.schema.project import (
    CreatedProject,
    CreateProject,
    DeletedProjects,
    ProjectListQuery,
    ProjectPage,
    ReadProject,
    UpdateProject,
)
from services.development.schema.run import DevelopmentRunAccepted, StartDevelopmentRun
from services.development.service import Projects, ProjectService


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Освободить пул соединений при остановке приложения
    """
    config = DevelopmentConfig.from_env()
    engine = create_development_engine()
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Projects.
    repository_factory = cast(Callable[[AsyncSession], Projects], ProjectRepository)
    app.state.project_service = ProjectService(engine, repository_factory)
    try:
        async with httpx.AsyncClient(
            timeout=INTEGRATION_REQUEST_SECONDS, follow_redirects=False
        ) as client:
            app.state.bitrix_client = BitrixClient(client, config.bitrix_webhook_url)
            app.state.workflow_client = WorkflowClient(client, config.workflow_url)
            yield
    finally:
        await engine.dispose()


async def get_project_service(request: Request) -> ProjectService:
    """
    Получить сервис проектов из состояния приложения
    """
    return request.app.state.project_service


ProjectServiceDependency = Annotated[ProjectService, Depends(get_project_service)]

app = FastAPI(lifespan=lifespan)


app.include_router(health_router("development"))
app.include_router(bitrix_router)


@app.exception_handler(BitrixError)
@app.exception_handler(RunRegistrationError)
async def bitrix_error(request: Request, exc: BitrixError) -> JSONResponse:
    """
    Возвращает причину ошибки интеграции Битрикс24
    """
    return JSONResponse(status_code=exc.status, content={"detail": str(exc)})


@app.put("/development/runs/{run_id}", status_code=202)
async def start_development(
    run_id: UUID, body: StartDevelopmentRun, request: Request, projects: ProjectServiceDependency
) -> DevelopmentRunAccepted:
    """
    Собирает контекст проекта и задачи и запускает преднастроенный сценарий
    """
    project = await projects.get(body.project_id)
    if project is None:
        raise HTTPException(404, "Проект не найден")
    source = await request.app.state.bitrix_client.get(body.bitrix_task_id)
    scenario = development_scenario(run_id, body, project, source)
    return await request.app.state.workflow_client.submit(run_id, scenario)


@app.post("/projects", status_code=201)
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
        raise HTTPException(status_code=404, detail="Проект не найден")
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
        raise HTTPException(status_code=404, detail="Проект не найден")
    return project


@app.exception_handler(InvalidProjectCursor)
async def invalid_cursor(request: Request, exc: InvalidProjectCursor) -> JSONResponse:
    """
    Возвращает причину отклонения курсора списка проектов
    """
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.get("/projects")
async def get_list(
    query: Annotated[ProjectListQuery, Query()], service: ProjectServiceDependency
) -> ProjectPage:
    """
    Получить страницу проектов с фильтрами и сортировкой
    """
    return await service.fetch_page(query)
