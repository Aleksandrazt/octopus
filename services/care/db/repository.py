"""
Операции с расписанием ухода, средствами, лекарствами, отметками, рецептами и назначениями
врача в PostgreSQL
"""

from collections.abc import Sequence
from datetime import date, time
from typing import cast as typing_cast
from typing import override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, String, cast, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.care.contracts import PrescriptionImages, Prescriptions, PrescriptionStores
from services.care.enums import CarePeriod
from services.care.models.care import (
    Intake,
    Medicine,
    Prescription,
    PrescriptionImage,
    Recipe,
    SkinProduct,
    SkinStep,
)
from services.care.schema.medicine import CreateMedicine, MedicineFilter, UpdateMedicine
from services.care.schema.prescription import (
    CreatePrescription,
    ImageSlot,
    PrescriptionFilter,
    UpdatePrescription,
)
from services.care.schema.recipe import CreateRecipe, RecipeFilter, UpdateRecipe
from services.care.schema.skin import CreateProduct, ProductFilter, StepInput, UpdateProduct
from services.common.db.ordering import PositionedMixin
from services.common.db.repository import Repository
from services.common.db.search import contains_text


class SkinStepRepository:
    """
    Репозиторий расписания ухода за кожей
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии
        """
        self._session = session

    async def ordered(self, weekday: int | None = None) -> list[SkinStep]:
        """
        Шаги дня недели или всей недели по дню, времени ухода и порядку
        """
        statement = select(SkinStep).order_by(SkinStep.weekday, SkinStep.period, SkinStep.position)
        if weekday is not None:
            statement = statement.where(SkinStep.weekday == weekday)
        return list(await self._session.scalars(statement))

    async def replace(
        self, weekday: int, period: CarePeriod, steps: Sequence[StepInput]
    ) -> list[SkinStep]:
        """
        Удалить прежние шаги ухода и записать новые по порядку

        Одновременная замена того же ухода упрётся в уникальность места шага.
        """
        await self._session.execute(
            delete(SkinStep).where(SkinStep.weekday == weekday, SkinStep.period == period)
        )
        created = [
            SkinStep(
                weekday=weekday,
                period=period,
                position=position,
                title=step.title,
                accent=step.accent,
            )
            for position, step in enumerate(steps)
        ]
        self._session.add_all(created)
        await self._session.flush()
        return created


class ProductRepository(Repository[SkinProduct, UUID, CreateProduct, UpdateProduct, ProductFilter]):
    """
    Репозиторий средств ухода
    """

    table = SkinProduct

    @override
    def _apply_filters(
        self, statement: Select[SkinProduct], filters: ProductFilter
    ) -> Select[SkinProduct]:
        """
        Добавить фильтры «в ходу» и по тексту
        """
        if filters.in_use is not None:
            statement = statement.where(self.table.in_use.is_(filters.in_use))
        if filters.search is not None:
            columns = (self.table.title, self.table.purpose, self.table.notes)
            statement = statement.where(contains_text(columns, filters.search))
        return statement


class MedicineRepository(
    Repository[Medicine, UUID, CreateMedicine, UpdateMedicine, MedicineFilter]
):
    """
    Репозиторий лекарств и витаминов
    """

    table = Medicine

    async def active(self) -> list[Medicine]:
        """
        Лекарства, которые сейчас принимаются, по названию
        """
        statement = select(self.table).where(self.table.active.is_(True)).order_by(self.table.title)
        return list(await self._session.scalars(statement))

    @override
    def _apply_filters(
        self, statement: Select[Medicine], filters: MedicineFilter
    ) -> Select[Medicine]:
        """
        Добавить фильтры по виду, приёму и тексту
        """
        if filters.kind:
            statement = statement.where(self.table.kind.in_(filters.kind))
        if filters.active is not None:
            statement = statement.where(self.table.active.is_(filters.active))
        if filters.search is not None:
            columns = (self.table.title, self.table.dose, self.table.notes)
            statement = statement.where(contains_text(columns, filters.search))
        return statement


class IntakeRepository:
    """
    Репозиторий отметок о приёме
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии
        """
        self._session = session

    async def on_day(self, day: date) -> list[Intake]:
        """
        Отметки дня
        """
        return list(await self._session.scalars(select(Intake).where(Intake.day == day)))

    async def mark(self, medicine_id: UUID, day: date, dose_time: time) -> Intake:
        """
        Отметить приём; повтор и одновременная отметка не создают второй записи
        """
        await self._session.execute(
            insert(Intake)
            .values(medicine_id=medicine_id, day=day, dose_time=dose_time)
            .on_conflict_do_nothing(constraint="uq_intakes_dose")
        )
        statement = select(Intake).where(
            Intake.medicine_id == medicine_id, Intake.day == day, Intake.dose_time == dose_time
        )
        return (await self._session.scalars(statement)).one()

    async def unmark(self, medicine_id: UUID, day: date, dose_time: time) -> None:
        """
        Снять отметку приёма; если её не было, ничего не меняется
        """
        await self._session.execute(
            delete(Intake).where(
                Intake.medicine_id == medicine_id,
                Intake.day == day,
                Intake.dose_time == dose_time,
            )
        )


class RecipeRepository(Repository[Recipe, UUID, CreateRecipe, UpdateRecipe, RecipeFilter]):
    """
    Репозиторий рецептов
    """

    table = Recipe

    @override
    def _apply_filters(self, statement: Select[Recipe], filters: RecipeFilter) -> Select[Recipe]:
        """
        Найти рецепты по названию, описанию и продуктам
        """
        if filters.search is not None:
            columns = (
                self.table.title,
                self.table.description,
                cast(self.table.ingredients, String),
            )
            statement = statement.where(contains_text(columns, filters.search))
        return statement


class PrescriptionRepository(
    Repository[Prescription, UUID, CreatePrescription, UpdatePrescription, PrescriptionFilter]
):
    """
    Репозиторий назначений врача
    """

    table = Prescription

    async def lock(self, prescription_ids: Sequence[UUID]) -> None:
        """
        Заблокировать назначения до конца транзакции

        Порядок по id не даёт двум одновременным удалениям заблокировать друг друга.
        """
        await self._session.execute(
            select(Prescription.id_)
            .where(Prescription.id_.in_(prescription_ids))
            .order_by(Prescription.id_)
            .with_for_update()
        )

    async def image_ids(self, prescription_ids: Sequence[UUID]) -> list[UUID]:
        """
        Фотографии указанных назначений
        """
        if not prescription_ids:
            return []
        statement = select(PrescriptionImage.id_).where(
            PrescriptionImage.prescription_id.in_(prescription_ids)
        )
        return list(await self._session.scalars(statement))

    @override
    def _apply_filters(
        self, statement: Select[Prescription], filters: PrescriptionFilter
    ) -> Select[Prescription]:
        """
        Найти назначения по поводу, врачу и тексту
        """
        if filters.search is not None:
            columns = (self.table.title, self.table.doctor, self.table.instructions)
            statement = statement.where(contains_text(columns, filters.search))
        return statement


class PrescriptionImageRepository(
    PositionedMixin, Repository[PrescriptionImage, UUID, ImageSlot, BaseModel, BaseModel]
):
    """
    Репозиторий метаданных фотографий назначения
    """

    table = PrescriptionImage
    owner = "prescription_id"
    owner_key = Prescription.id_


def prescription_stores(session: AsyncSession) -> PrescriptionStores:
    """
    Собрать репозитории назначений одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах
    return PrescriptionStores(
        prescriptions=typing_cast(Prescriptions, PrescriptionRepository(session)),
        images=typing_cast(PrescriptionImages, PrescriptionImageRepository(session)),
    )
