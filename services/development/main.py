"""
Точка входа в сервис разработки
"""

from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Query

from services.common.constant.response import HealthResponse, OperationStatus
from services.common.constant.shema import CursorPagination
from services.development.schema.main import CreateProject, ReadProject, UpdateProject

app = FastAPI()


@app.get("/health")
async def health() -> HealthResponse:
    """
    Проверка что сервис работает
    """
    return HealthResponse(status="ok", service="development")


@app.post("/projects")
async def create(record: CreateProject) -> UUID:
    """
    Создать новый проект
    """


@app.post("/projects/{id}")
async def update(id: UUID, record: UpdateProject) -> OperationStatus:
    """
    Обновить информацию о проекте
    """


@app.post("/delete")
async def delete_mass(ids: list[UUID]) -> OperationStatus:
    """
    Массовое удаление проектов
    """


@app.get("/projects/{id}")
async def read(id: UUID) -> ReadProject:
    """
    Прочесь проект
    """


@app.get("/projects")
async def get_list(cursor: Annotated[CursorPagination, Query()]) -> list[ReadProject]:
    """
    Прочесть массово
    """
