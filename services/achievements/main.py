"""
Сервис ачивок
"""

import asyncio
from collections.abc import AsyncGenerator, Callable
from contextlib import AsyncExitStack, asynccontextmanager, suppress
from datetime import date, datetime
from typing import Annotated, Final, cast
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, FastAPI
from sqlalchemy.ext.asyncio import AsyncSession

from services.achievements.config import AchievementsConfig
from services.achievements.contracts import Achievements
from services.achievements.db.repository import AchievementRepository
from services.achievements.schema.achievement import (
    AchievementBoard,
    ReadAchievement,
    SyncResult,
)
from services.achievements.service import AchievementService
from services.achievements.source_client import HttpAchievementSource
from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database
from services.common.db.unit_of_work import UnitOfWork
from services.common.dependencies import state_dependency
from services.common.diary.client import DIARY_HTTP_TIMEOUT, HttpDiary
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.scheduling import LoopHealth, periodically
from services.common.timeouts import ACHIEVEMENT_SOURCE_SECONDS

PREFIX: Final = "/achievements"
TAG: Final = "Achievements"


def today_in(zone: ZoneInfo) -> Callable[[], date]:
    """
    Источник сегодняшней даты в часовом поясе получения ачивок
    """
    return lambda: datetime.now(zone).date()


async def _build_service(config: AchievementsConfig, stack: AsyncExitStack) -> AchievementService:
    """
    Собрать сервис с клиентами подключённых разделов и дневника
    """
    engine = DatabaseEngine(database_url())
    stack.push_async_callback(engine.dispose)
    sources_http = await stack.enter_async_context(
        httpx.AsyncClient(timeout=ACHIEVEMENT_SOURCE_SECONDS)
    )
    sources = {
        source.value: HttpAchievementSource(sources_http, url, source.value)
        for source, url in config.sources.items()
    }
    diary = None
    if config.diary_url:
        diary_http = await stack.enter_async_context(httpx.AsyncClient(timeout=DIARY_HTTP_TIMEOUT))
        diary = HttpDiary(diary_http, config.diary_url)
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Achievements
    stores = cast(Callable[[AsyncSession], Achievements], AchievementRepository)
    return AchievementService(
        UnitOfWork(engine, stores), sources, diary, today_in(config.time_zone)
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервис, запустить фоновый опрос разделов и остановить его при выключении
    """
    config = AchievementsConfig.from_env()
    async with AsyncExitStack() as stack:
        service = await _build_service(config, stack)
        app.state.achievement_service = service
        loop = asyncio.create_task(
            periodically(service.sync_quietly, LoopHealth(), config.sync_seconds)
        )
        try:
            yield
        finally:
            loop.cancel()
            with suppress(asyncio.CancelledError):
                await loop


ServiceDependency = Annotated[
    AchievementService,
    Depends(state_dependency("achievement_service", AchievementService)),
]

router = APIRouter(prefix=PREFIX, tags=[TAG])


@router.get("")
async def board(service: ServiceDependency) -> AchievementBoard:
    """
    Открытые ачивки и закрытые ачивки подключённых разделов
    """
    return AchievementBoard.from_data(await service.board())


@router.post("/sync")
async def sync(service: ServiceDependency) -> SyncResult:
    """
    Опросить разделы сейчас и вернуть ачивки, полученные при этом опросе
    """
    report = await service.sync()
    return SyncResult(
        unlocked=[ReadAchievement.from_data(item) for item in report.unlocked],
        unreachable=list(report.unreachable),
    )


app = FastAPI(lifespan=lifespan)
handle_unavailable_database(app)
install_monitoring(app, Service.ACHIEVEMENTS)
app.include_router(health_router(Service.ACHIEVEMENTS))
app.include_router(router)
