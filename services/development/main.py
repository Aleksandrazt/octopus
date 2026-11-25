"""
Точка входа в сервис разработки
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response

from services.common.constant.enums import Status
from services.common.errors import http_error
from services.common.health import health_router
from services.common.schemas.response import OperationStatus
from services.development.cursor import InvalidProjectCursor
from services.development.db.engine import DevelopmentEngine
from services.development.db.repository import ProjectRepository
from services.development.schema.project import (
    CreateProject,
    ProjectListQuery,
    ProjectPage,
    ReadProject,
    UpdateProject,
)
from services.development.service import ProjectService


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Освободить пул соединений при остановке приложения
    """
    engine = DevelopmentEngine()
    app.state.project_service = ProjectService(engine, ProjectRepository)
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
async def create(record: CreateProject, service: ProjectServiceDependency) -> UUID:
    """
    Создать новый проект
    """
    return await service.create(record)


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
async def delete_mass(
    ids: list[UUID], response: Response, service: ProjectServiceDependency
) -> OperationStatus:
    """
    Массовое удаление проектов
    """
    deleted = await service.delete_many(ids)
    response.headers["X-Deleted-Count"] = str(deleted)
    return OperationStatus(status=Status.OK)


@app.get("/projects/{project_id}")
async def read(project_id: UUID, service: ProjectServiceDependency) -> ReadProject:
    """
    Прочитать проект
    """
    project = await service.get(project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    return project


@app.get("/projects")
@http_error((InvalidProjectCursor,), 400, None)
async def get_list(
    query: Annotated[ProjectListQuery, Query()], service: ProjectServiceDependency
) -> ProjectPage:
    """
    Получить страницу проектов с фильтрами и сортировкой
    """
    return await service.fetch_page(query)
