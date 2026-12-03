"""
Точка входа в сервис разработки
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from typing import Annotated, cast
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Status
from services.common.health import health_router
from services.common.schemas.response import OperationStatus
from services.development.cursor import InvalidProjectCursor
from services.development.db.engine import create_development_engine
from services.development.db.repository import ProjectRepository
from services.development.schema.project import (
    CreatedProject,
    CreateProject,
    DeletedProjects,
    ProjectListQuery,
    ProjectPage,
    ReadProject,
    UpdateProject,
)
from services.development.service import Projects, ProjectService


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Освободить пул соединений при остановке приложения
    """
    engine = create_development_engine()
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Projects.
    repository_factory = cast(Callable[[AsyncSession], Projects], ProjectRepository)
    app.state.project_service = ProjectService(engine, repository_factory)
    try:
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
