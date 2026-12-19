"""
Сервис планируемых покупок
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Final, cast

from fastapi import APIRouter, Depends, FastAPI, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.cursor import InvalidCursor
from services.wishlist.achievements import ACHIEVEMENTS
from services.wishlist.contracts import Wishes
from services.wishlist.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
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
ITEMS_PREFIX: Final = "/wishlist/items"
TAG: Final = "Wishlist"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис покупок и освободить пул соединений при остановке
    """
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Wishes.
    repository_factory = cast(Callable[[AsyncSession], Wishes], WishRepository)
    app.state.wish_service = WishService(engine, repository_factory)
    try:
        yield
    finally:
        await engine.dispose()


get_wish_service = state_dependency("wish_service", WishService)
WishServiceDependency = Annotated[WishService, Depends(get_wish_service)]

overview = APIRouter(prefix="/wishlist", tags=[TAG])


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


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
handle_unavailable_database(app)
install_monitoring(app, Service.WISHLIST)
app.include_router(health_router(Service.WISHLIST))
app.include_router(achievements_router())
app.include_router(
    crud_router(
        ITEMS_PREFIX,
        TAG,
        get_wish_service,
        CrudSchemas(CreateWish, UpdateWish, WishListQuery, ReadWish, WishPage),
        WISH_NOT_FOUND,
        id_name="item_id",
    )
)
app.include_router(overview)
