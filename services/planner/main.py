"""
Сервис планов на день
"""

from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from datetime import date
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, FastAPI, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import not_found, ok
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.secrets import credentials_or_env
from services.common.timeouts import planner_calendar_timeout, planner_suggestions_timeout
from services.planner.achievements import ACHIEVEMENTS
from services.planner.calendar.account import AppleAccounts
from services.planner.calendar.caldav import CALDAV_HTTP_TIMEOUT, CalDavCalendar
from services.planner.config import PlannerConfig
from services.planner.contracts import (
    CalendarDay,
    PlanItems,
    PlannerStores,
    Routines,
    SuggestionSource,
    Templates,
)
from services.planner.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
from services.planner.db.repository import (
    CalendarSnapshotRepository,
    PlanItemRepository,
    RoutineRepository,
    TemplateRepository,
)
from services.planner.schema.day import (
    CalendarState,
    DayPlan,
    DayQuery,
    ReadCalendarEvent,
    SuggestionsResponse,
)
from services.planner.schema.plan import (
    CreatedPlanItem,
    CreatePlanItem,
    CreateRoutine,
    CreateTemplate,
    ReadPlanItem,
    ReadRoutine,
    ReadTemplate,
    UpdatePlanItem,
    UpdateRoutine,
)
from services.planner.service import CalendarDays, PlannerService, SuggestionService
from services.planner.suggestions import (
    SUGGESTIONS_HTTP_TIMEOUT,
    HttpCare,
    HttpNotes,
    HttpProjects,
    HttpPublications,
    HttpRoadmap,
    HttpTracker,
)

ITEM_NOT_FOUND: Final = "Дело не найдено"
ROUTINE_NOT_FOUND: Final = "Регулярное дело не найдено"
TEMPLATE_NOT_FOUND: Final = "Заготовка не найдена"
CREDENTIALS_HTTP_TIMEOUT: Final = 10


def planner_stores(session: AsyncSession) -> PlannerStores:
    """
    Собрать репозитории Planner одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    return PlannerStores(
        items=cast(PlanItems, PlanItemRepository(session)),
        routines=cast(Routines, RoutineRepository(session)),
        templates=cast(Templates, TemplateRepository(session)),
        calendar=CalendarSnapshotRepository(session),
    )


def suggestion_sources(http: httpx.AsyncClient, config: PlannerConfig) -> list[SuggestionSource]:
    """
    Источники подсказок, адреса которых настроены
    """
    clients = (
        (HttpTracker, config.tracker_url),
        (HttpPublications, config.publications_url),
        (HttpRoadmap, config.roadmap_url),
        (HttpProjects, config.roadmap_url),
        (HttpNotes, config.notes_url),
        (HttpCare, config.care_url),
    )
    return [client(http, url) for client, url in clients if url]


def apple_accounts(client: httpx.AsyncClient, config: PlannerConfig) -> AppleAccounts:
    """
    Учётная запись iCloud: запись Credentials, а без неё или без связи — переменные окружения
    """
    records = credentials_or_env(
        client, config.credentials_url, config.credentials_token, config.account_environment()
    )
    return AppleAccounts(records, config.account_key)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы плана дня и освободить соединения при остановке
    """
    config = PlannerConfig.from_env()
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    async with AsyncExitStack() as stack:
        credentials_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=CREDENTIALS_HTTP_TIMEOUT)
        )
        caldav_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=CALDAV_HTTP_TIMEOUT)
        )
        sources_http = await stack.enter_async_context(
            httpx.AsyncClient(timeout=SUGGESTIONS_HTTP_TIMEOUT)
        )
        accounts = apple_accounts(credentials_http, config)
        calendar = CalendarDays(
            engine,
            planner_stores,
            accounts,
            CalDavCalendar(caldav_http, config.caldav_url),
            planner_calendar_timeout(),
        )
        app.state.planner_service = PlannerService(engine, planner_stores, calendar)
        app.state.suggestion_service = SuggestionService(
            suggestion_sources(sources_http, config), planner_suggestions_timeout()
        )
        try:
            yield
        finally:
            await engine.dispose()


PlannerDependency = Annotated[
    PlannerService, Depends(state_dependency("planner_service", PlannerService))
]
SuggestionDependency = Annotated[
    SuggestionService, Depends(state_dependency("suggestion_service", SuggestionService))
]

router = APIRouter(prefix="/planner", tags=["Planner"])


def calendar_state(calendar: CalendarDay) -> CalendarState:
    """
    Состояние календаря дня в формате ответа
    """
    return CalendarState(
        connected=calendar.connected,
        error=calendar.error,
        events=[ReadCalendarEvent.model_validate(event) for event in calendar.events],
        synced_at=calendar.synced_at,
    )


@router.get("/days/{day}")
async def read_day(
    day: date, query: Annotated[DayQuery, Query()], service: PlannerDependency
) -> DayPlan:
    """
    Собрать день: свои дела, повторения регулярных дел и события календаря
    """
    items, calendar = await service.day(day, ZoneInfo(query.tz))
    return DayPlan(
        day=day,
        items=[ReadPlanItem.model_validate(item) for item in items],
        calendar=calendar_state(calendar),
    )


@router.post("/days/{day}/calendar-sync")
async def sync_calendar(
    day: date, query: Annotated[DayQuery, Query()], service: PlannerDependency
) -> CalendarState:
    """
    Заново получить события дня из календаря Apple; при сбое остаются прошлые события
    """
    return calendar_state(await service.sync_calendar(day, ZoneInfo(query.tz)))


@router.get("/suggestions")
async def suggestions(service: SuggestionDependency) -> SuggestionsResponse:
    """
    Готовые дела из трекера и публикаций
    """
    return SuggestionsResponse.model_validate(await service.collect())


@router.post("/items", status_code=HTTPStatus.CREATED)
async def create_item(record: CreatePlanItem, service: PlannerDependency) -> CreatedPlanItem:
    """
    Добавить дело на день; повтор напоминания дневника возвращает уже созданное дело
    """
    item_id, created = await service.add_item(record)
    return CreatedPlanItem(id=item_id, created=created)


@router.patch("/items/{item_id}")
async def update_item(
    item_id: UUID, record: UpdatePlanItem, service: PlannerDependency
) -> OperationStatus:
    """
    Изменить дело, отметить сделанным или перенести на другой день
    """
    if not await service.update_item(item_id, record):
        raise not_found(ITEM_NOT_FOUND)
    return ok()


@router.delete("/items/{item_id}")
async def delete_item(item_id: UUID, service: PlannerDependency) -> OperationStatus:
    """
    Удалить дело из дня
    """
    if not await service.delete_item(item_id):
        raise not_found(ITEM_NOT_FOUND)
    return ok()


@router.get("/routines")
async def list_routines(service: PlannerDependency) -> list[ReadRoutine]:
    """
    Все регулярные дела
    """
    return [ReadRoutine.model_validate(routine) for routine in await service.routines()]


@router.post("/routines", status_code=HTTPStatus.CREATED)
async def create_routine(record: CreateRoutine, service: PlannerDependency) -> CreatedRecord:
    """
    Создать регулярное дело
    """
    return CreatedRecord(id=await service.add_routine(record))


@router.get("/routines/{routine_id}")
async def read_routine(routine_id: UUID, service: PlannerDependency) -> ReadRoutine:
    """
    Прочитать регулярное дело
    """
    routine = await service.get_routine(routine_id)
    if routine is None:
        raise not_found(ROUTINE_NOT_FOUND)
    return ReadRoutine.model_validate(routine)


@router.patch("/routines/{routine_id}")
async def update_routine(
    routine_id: UUID, record: UpdateRoutine, service: PlannerDependency
) -> OperationStatus:
    """
    Изменить регулярное дело
    """
    if not await service.update_routine(routine_id, record):
        raise not_found(ROUTINE_NOT_FOUND)
    return ok()


@router.delete("/routines/{routine_id}")
async def delete_routine(routine_id: UUID, service: PlannerDependency) -> OperationStatus:
    """
    Удалить регулярное дело
    """
    if not await service.delete_routine(routine_id):
        raise not_found(ROUTINE_NOT_FOUND)
    return ok()


@router.get("/templates")
async def list_templates(service: PlannerDependency) -> list[ReadTemplate]:
    """
    Свои заготовки дел
    """
    return [ReadTemplate.model_validate(template) for template in await service.templates()]


@router.post("/templates", status_code=HTTPStatus.CREATED)
async def create_template(record: CreateTemplate, service: PlannerDependency) -> CreatedRecord:
    """
    Сохранить свою заготовку дела
    """
    return CreatedRecord(id=await service.add_template(record))


@router.delete("/templates/{template_id}")
async def delete_template(template_id: UUID, service: PlannerDependency) -> OperationStatus:
    """
    Удалить заготовку
    """
    if not await service.delete_template(template_id):
        raise not_found(TEMPLATE_NOT_FOUND)
    return ok()


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(IntegrityError, integrity_error_response)
handle_unavailable_database(app)
install_monitoring(app, Service.PLANNER)
app.include_router(health_router(Service.PLANNER))
app.include_router(achievements_router())
app.include_router(router)
