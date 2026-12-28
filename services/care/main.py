"""
Здоровье и уход: расписание ухода за кожей, средства, лекарства с отметками о приёме,
рецепты и назначения врача
"""

from collections.abc import AsyncGenerator, Callable, Sequence
from contextlib import asynccontextmanager
from datetime import date
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Path
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.care.achievements import ACHIEVEMENTS
from services.care.config import CareConfig
from services.care.contracts import Intakes, Medicines, Products, Recipes, SkinSteps
from services.care.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
from services.care.db.repository import (
    IntakeRepository,
    MedicineRepository,
    ProductRepository,
    RecipeRepository,
    SkinStepRepository,
    prescription_stores,
)
from services.care.enums import CarePeriod
from services.care.prescription_routes import PRESCRIPTION_NOT_FOUND, prescription_router
from services.care.prescription_service import PrescriptionNotFoundError, PrescriptionService
from services.care.schema.day import CareDay
from services.care.schema.medicine import (
    CreateMedicine,
    DoseState,
    MarkIntake,
    MedicineListQuery,
    MedicinePage,
    ReadMedicine,
    UpdateMedicine,
)
from services.care.schema.recipe import (
    CreateRecipe,
    ReadRecipe,
    RecipeListQuery,
    RecipePage,
    UpdateRecipe,
)
from services.care.schema.skin import (
    CreateProduct,
    ProductListQuery,
    ProductPage,
    ReadProduct,
    ReadSlot,
    ReadStep,
    ReplaceSteps,
    SkinSchedule,
    UpdateProduct,
)
from services.care.service import (
    CareSlot,
    Dose,
    MedicineService,
    NotScheduledError,
    ProductService,
    RecipeService,
    SkinService,
)
from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.files import LocalFileStorage, UploadError
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import error_response, not_found
from services.common.schemas.cursor import InvalidCursor
from services.common.uploads import upload_error_response

PRODUCT_NOT_FOUND: Final = "Средство не найдено"
MEDICINE_NOT_FOUND: Final = "Лекарство не найдено"
RECIPE_NOT_FOUND: Final = "Рецепт не найден"
PREFIX: Final = "/care"
TAG: Final = "Care"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы раздела и освободить пул соединений при остановке
    """
    config = CareConfig.from_env()
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах Care.
    app.state.skin_service = SkinService(
        engine, cast(Callable[[AsyncSession], SkinSteps], SkinStepRepository)
    )
    app.state.product_service = ProductService(
        engine, cast(Callable[[AsyncSession], Products], ProductRepository)
    )
    app.state.medicine_service = MedicineService(
        engine,
        cast(Callable[[AsyncSession], Medicines], MedicineRepository),
        cast(Callable[[AsyncSession], Intakes], IntakeRepository),
    )
    app.state.recipe_service = RecipeService(
        engine, cast(Callable[[AsyncSession], Recipes], RecipeRepository)
    )
    app.state.prescription_service = PrescriptionService(
        engine, prescription_stores, LocalFileStorage(config.files_dir), config.max_image_bytes
    )
    try:
        yield
    finally:
        await engine.dispose()


get_skin_service = state_dependency("skin_service", SkinService)
get_product_service = state_dependency("product_service", ProductService)
get_medicine_service = state_dependency("medicine_service", MedicineService)
get_recipe_service = state_dependency("recipe_service", RecipeService)
SkinDependency = Annotated[SkinService, Depends(get_skin_service)]
MedicineDependency = Annotated[MedicineService, Depends(get_medicine_service)]
Weekday = Annotated[int, Path(ge=1, le=7)]

router = APIRouter(prefix=PREFIX, tags=[TAG])


def read_slot(slot: CareSlot) -> ReadSlot:
    """
    Уход в ответе API
    """
    return ReadSlot(
        weekday=slot.weekday,
        period=slot.period,
        steps=[ReadStep.model_validate(step) for step in slot.steps],
    )


def dose_state(dose: Dose) -> DoseState:
    """
    Приём в ответе API
    """
    medicine = dose.medicine
    return DoseState(
        medicine_id=medicine.id_,
        title=medicine.title,
        kind=medicine.kind,
        dose=medicine.dose,
        time=dose.dose_time,
        taken=dose.taken_at is not None,
        taken_at=dose.taken_at,
    )


def read_slots(slots: Sequence[CareSlot]) -> list[ReadSlot]:
    """
    Уходы в ответе API по порядку
    """
    return [read_slot(slot) for slot in slots]


@router.get("/skin/schedule")
async def skin_schedule(service: SkinDependency) -> SkinSchedule:
    """
    Расписание ухода за кожей на неделю: утро и вечер каждого дня
    """
    return SkinSchedule(slots=read_slots(await service.week()))


@router.put("/skin/schedule/{weekday}/{period}")
async def replace_steps(
    weekday: Weekday, period: CarePeriod, record: ReplaceSteps, service: SkinDependency
) -> ReadSlot:
    """
    Заменить шаги ухода в день недели утром или вечером; повтор даёт тот же результат
    """
    return read_slot(await service.replace(weekday, period, record.steps))


@router.get("/days/{day}")
async def care_day(day: date, skin: SkinDependency, medicines: MedicineDependency) -> CareDay:
    """
    Что сделать в этот день: уход за кожей утром и вечером и приёмы лекарств с отметками
    """
    return CareDay(
        day=day,
        skin=read_slots(await skin.day(day)),
        doses=[dose_state(dose) for dose in await medicines.day(day)],
    )


@router.put("/medicines/{medicine_id}/intakes")
async def mark_intake(
    medicine_id: UUID, record: MarkIntake, service: MedicineDependency
) -> DoseState:
    """
    Отметить приём выпитым или снять отметку; повтор ничего не меняет
    """
    try:
        dose = await service.mark(medicine_id, record.day, record.time, record.taken)
    except NotScheduledError as error:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, str(error)) from error
    if dose is None:
        raise not_found(MEDICINE_NOT_FOUND)
    return dose_state(dose)


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
app.add_exception_handler(UploadError, upload_error_response)
app.add_exception_handler(
    PrescriptionNotFoundError, error_response(HTTPStatus.NOT_FOUND, PRESCRIPTION_NOT_FOUND)
)
handle_unavailable_database(app)
install_monitoring(app, Service.CARE)
app.include_router(health_router(Service.CARE))
app.include_router(achievements_router())
app.include_router(router)
app.include_router(prescription_router(PREFIX, TAG))
app.include_router(
    crud_router(
        f"{PREFIX}/skin/products",
        TAG,
        get_product_service,
        CrudSchemas(CreateProduct, UpdateProduct, ProductListQuery, ReadProduct, ProductPage),
        PRODUCT_NOT_FOUND,
    )
)
app.include_router(
    crud_router(
        f"{PREFIX}/medicines",
        TAG,
        get_medicine_service,
        CrudSchemas(CreateMedicine, UpdateMedicine, MedicineListQuery, ReadMedicine, MedicinePage),
        MEDICINE_NOT_FOUND,
    )
)
app.include_router(
    crud_router(
        f"{PREFIX}/recipes",
        TAG,
        get_recipe_service,
        CrudSchemas(CreateRecipe, UpdateRecipe, RecipeListQuery, ReadRecipe, RecipePage),
        RECIPE_NOT_FOUND,
    )
)
