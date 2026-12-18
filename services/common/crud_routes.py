"""
Стандартные маршруты CRUD сущности: список, создание, удаление списком, чтение и изменение
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from http import HTTPStatus
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from services.common.constant.enums import Status
from services.common.crud import CrudService
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords


@dataclass(frozen=True, slots=True)
class CrudSchemas:
    """
    Модели API одной сущности: создание, изменение, параметры списка, чтение и страница
    """

    create: type[BaseModel]
    update: type[BaseModel]
    query: type[BaseModel]
    read: type[BaseModel]
    page: type[BaseModel]


def crud_router(
    prefix: str,
    tag: str,
    service: Callable[[Request], Awaitable[CrudService]],
    schemas: CrudSchemas,
    not_found: str,
) -> APIRouter:
    """
    Маршруты списка, создания, чтения, изменения и массового удаления одной сущности
    """
    router = APIRouter(prefix=prefix, tags=[tag])
    Service = Annotated[CrudService, Depends(service)]
    Create, Update, Query_, Read, Page = (
        schemas.create,
        schemas.update,
        schemas.query,
        schemas.read,
        schemas.page,
    )

    def missing() -> HTTPException:
        """
        Ответ об отсутствующей записи
        """
        return HTTPException(HTTPStatus.NOT_FOUND, not_found)

    @router.post("", status_code=HTTPStatus.CREATED)
    async def create(record: Create, crud: Service) -> CreatedRecord:
        """
        Добавить запись
        """
        return CreatedRecord(id=await crud.create(record))

    @router.get("", response_model=Page)
    async def get_list(query: Annotated[Query_, Query()], crud: Service) -> Any:
        """
        Получить страницу записей с фильтрами и сортировкой
        """
        page = await crud.fetch_page(
            filters=query.filters(),
            sort=query.sort(),
            cursor=query.cursor,
            limit=query.limit,
        )
        return Page(
            items=[Read.model_validate(item) for item in page.items], next_cursor=page.next_cursor
        )

    @router.post("/bulk-delete")
    async def delete_many(ids: list[UUID], crud: Service) -> DeletedRecords:
        """
        Удалить записи по идентификаторам
        """
        return DeletedRecords(deleted=await crud.delete_many(ids))

    @router.get("/{record_id}", response_model=Read)
    async def read(record_id: UUID, crud: Service) -> Any:
        """
        Прочитать запись
        """
        record = await crud.get(record_id)
        if record is None:
            raise missing()
        return Read.model_validate(record)

    @router.patch("/{record_id}")
    async def update(record_id: UUID, record: Update, crud: Service) -> OperationStatus:
        """
        Изменить запись
        """
        if not await crud.update(record_id, record):
            raise missing()
        return OperationStatus(status=Status.OK)

    return router
