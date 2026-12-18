"""
Стандартные маршруты CRUD сущности: список, создание, удаление списком, чтение и изменение
"""

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Annotated, Any, Final, Protocol
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Path, Query, Request
from pydantic import BaseModel

from services.common.crud import PageSlice
from services.common.responses import not_found, ok
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.common.schemas.sorting import SortField, SortSpec

__all__ = ["DEFAULT_ID_NAME", "CrudOperations", "CrudSchemas", "crud_router"]

DEFAULT_ID_NAME: Final = "record_id"


class CrudOperations(Protocol):
    """
    Операции сервиса, нужные стандартным маршрутам; им соответствует CrudService
    """

    async def create(self, record: Any) -> UUID:
        """
        Сохраняет запись и возвращает её UUID
        """
        ...

    async def get(self, record_id: UUID) -> Any | None:
        """
        Читает запись
        """
        ...

    async def update(self, record_id: UUID, record: Any) -> bool:
        """
        Изменяет запись и сообщает, существовала ли она
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет записи и возвращает их количество
        """
        ...

    async def fetch_page(
        self,
        *,
        filters: Any,
        sort: SortSpec[SortField] | None,
        cursor: str | None,
        limit: int,
    ) -> PageSlice[Any]:
        """
        Читает страницу записей с курсором продолжения
        """
        ...


@dataclass(frozen=True, slots=True)
class CrudSchemas:
    """
    Модели API одной сущности: создание, изменение, параметры списка, чтение и страница

    Модель параметров списка даёт filters() и sort(), а также cursor и limit.
    """

    create: type[BaseModel]
    update: type[BaseModel]
    query: type[BaseModel]
    read: type[BaseModel]
    page: type[BaseModel]


def crud_router(
    prefix: str,
    tag: str,
    service: Callable[[Request], Awaitable[CrudOperations]],
    schemas: CrudSchemas,
    not_found_detail: str,
    *,
    id_name: str = DEFAULT_ID_NAME,
    max_ids: int | None = None,
) -> APIRouter:
    """
    Маршруты списка, создания, чтения, изменения и массового удаления одной сущности

    id_name задаёт имя параметра пути записи в схеме OpenAPI, например work_id.
    max_ids ограничивает число UUID в одном запросе массового удаления.
    Особые маршруты сервиса с путями вида /groups подключаются раньше этого
    роутера: иначе их перехватит чтение записи по UUID.
    """
    router = APIRouter(prefix=prefix, tags=[tag])
    Service = Annotated[CrudOperations, Depends(service)]
    RecordId = Annotated[UUID, Path(alias=id_name)]
    Ids = Annotated[list[UUID], Body(max_length=max_ids)]
    record_path = f"/{{{id_name}}}"
    Create, Update, Query_, Read, Page = (
        schemas.create,
        schemas.update,
        schemas.query,
        schemas.read,
        schemas.page,
    )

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
    async def delete_many(ids: Ids, crud: Service) -> DeletedRecords:
        """
        Удалить записи по идентификаторам
        """
        return DeletedRecords(deleted=await crud.delete_many(ids))

    @router.get(record_path, response_model=Read)
    async def read(record_id: RecordId, crud: Service) -> Any:
        """
        Прочитать запись
        """
        record = await crud.get(record_id)
        if record is None:
            raise not_found(not_found_detail)
        return Read.model_validate(record)

    @router.patch(record_path)
    async def update(record_id: RecordId, record: Update, crud: Service) -> OperationStatus:
        """
        Изменить запись
        """
        if not await crud.update(record_id, record):
            raise not_found(not_found_detail)
        return ok()

    return router
