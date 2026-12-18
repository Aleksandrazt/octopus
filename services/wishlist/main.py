"""
Сервис планируемых покупок
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.wishlist.contracts import Wishes
from services.wishlist.db.repository import WishRepository
from services.wishlist.schema.item import (
    CategoryUsage,
    CreateWish,
    CurrencyTotal,
    ReadWish,
    UpdateWish,
    WishFilter,
    WishListQuery,
    WishPage,
)
from services.wishlist.service import WishService

WISH_NOT_FOUND: Final = "Покупка не найдена"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис покупок и освободить пул соединений при остановке
    """
    engine = DatabaseEngine(database_url())
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Wishes.
    repository_factory = cast(Callable[[AsyncSession], Wishes], WishRepository)
    app.state.wish_service = WishService(engine, repository_factory)
    try:
        yield
    finally:
        await engine.dispose()


get_wish_service = state_dependency("wish_service", WishService)
WishServiceDependency = Annotated[WishService, Depends(get_wish_service)]

router = APIRouter(prefix="/wishlist/items", tags=["Wishlist"])
overview = APIRouter(prefix="/wishlist", tags=["Wishlist"])


def wish_not_found() -> HTTPException:
    """
    Формирует ответ об отсутствующей покупке
    """
    return HTTPException(HTTPStatus.NOT_FOUND, WISH_NOT_FOUND)


@overview.get("/categories")
async def categories(service: WishServiceDependency) -> list[CategoryUsage]:
    """
    Получить категории покупок с числом покупок в каждой
    """
    return [CategoryUsage(name=name, count=count) for name, count in await service.categories()]


@overview.get("/totals")
async def totals(
    filters: Annotated[WishFilter, Query()], service: WishServiceDependency
) -> list[CurrencyTotal]:
    """
    Получить сумму цен отобранных покупок по валютам
    """
    return [
        CurrencyTotal(currency=currency, total=total, count=count)
        for currency, total, count in await service.totals(filters)
    ]


@router.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreateWish, service: WishServiceDependency) -> CreatedRecord:
    """
    Добавить планируемую покупку
    """
    return CreatedRecord(id=await service.create(record))


@router.get("")
async def get_list(
    query: Annotated[WishListQuery, Query()], service: WishServiceDependency
) -> WishPage:
    """
    Получить страницу покупок с фильтрами и сортировкой
    """
    page = await service.fetch_page(
        filters=query.filters(),
        sort=query.sort(),
        cursor=query.cursor,
        limit=query.limit,
    )
    return WishPage(
        items=[ReadWish.model_validate(item) for item in page.items],
        next_cursor=page.next_cursor,
    )


@router.post("/bulk-delete")
async def delete_many(ids: list[UUID], service: WishServiceDependency) -> DeletedRecords:
    """
    Удалить покупки по идентификаторам
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@router.get("/{item_id}")
async def read(item_id: UUID, service: WishServiceDependency) -> ReadWish:
    """
    Прочитать покупку
    """
    item = await service.get(item_id)
    if item is None:
        raise wish_not_found()
    return ReadWish.model_validate(item)


@router.patch("/{item_id}")
async def update(
    item_id: UUID, record: UpdateWish, service: WishServiceDependency
) -> OperationStatus:
    """
    Изменить покупку
    """
    if not await service.update(item_id, record):
        raise wish_not_found()
    return OperationStatus(status=Status.OK)


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
install_monitoring(app, Service.WISHLIST)
app.include_router(health_router(Service.WISHLIST))
app.include_router(router)
app.include_router(overview)
