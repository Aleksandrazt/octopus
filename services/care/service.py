"""
Сценарии ухода за кожей, приёма лекарств и рецептов
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Final
from uuid import UUID

from services.care.contracts import (
    Intakes,
    MedicineData,
    Medicines,
    ProductData,
    Products,
    RecipeData,
    Recipes,
    SkinStepData,
    SkinSteps,
)
from services.care.dosing import due_times
from services.care.enums import CarePeriod
from services.care.schema.medicine import CreateMedicine, MedicineFilter, UpdateMedicine
from services.care.schema.recipe import CreateRecipe, RecipeFilter, UpdateRecipe
from services.care.schema.skin import CreateProduct, ProductFilter, StepInput, UpdateProduct
from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork

WEEKDAYS: Final = range(1, 8)


@dataclass(frozen=True, slots=True)
class CareSlot:
    """
    Уход в день недели утром или вечером и его шаги по порядку
    """

    weekday: int
    period: CarePeriod
    steps: Sequence[SkinStepData]


def slots_of(steps: Sequence[SkinStepData], weekdays: Sequence[int]) -> list[CareSlot]:
    """
    Уходы дней недели по порядку, включая пустые
    """
    grouped: dict[tuple[int, CarePeriod], list[SkinStepData]] = {}
    for step in steps:
        grouped.setdefault((step.weekday, step.period), []).append(step)
    return [
        CareSlot(weekday, period, grouped.get((weekday, period), []))
        for weekday in weekdays
        for period in CarePeriod
    ]


class SkinService[Session]:
    """
    Расписание ухода за кожей на неделю
    """

    def __init__(
        self, engine: Transactions[Session], steps_factory: Callable[[Session], SkinSteps]
    ) -> None:
        """
        Сохранить движок и фабрику репозиториев шагов
        """
        self._steps = UnitOfWork(engine, steps_factory)

    async def week(self) -> list[CareSlot]:
        """
        Все четырнадцать уходов недели: по утру и вечеру на каждый день
        """
        async with self._steps() as repository:
            steps = await repository.ordered()
        return slots_of(steps, WEEKDAYS)

    async def day(self, day: date) -> list[CareSlot]:
        """
        Утренний и вечерний уход в день недели этой даты
        """
        weekday = day.isoweekday()
        async with self._steps() as repository:
            steps = await repository.ordered(weekday)
        return slots_of(steps, [weekday])

    async def replace(
        self, weekday: int, period: CarePeriod, steps: Sequence[StepInput]
    ) -> CareSlot:
        """
        Заменить шаги одного ухода целиком
        """
        async with self._steps() as repository:
            saved = await repository.replace(weekday, period, steps)
        return CareSlot(weekday, period, saved)


class ProductService[Session](
    CrudService[Session, ProductData, CreateProduct, UpdateProduct, ProductFilter, Products]
):
    """
    Управление средствами ухода
    """


@dataclass(frozen=True, slots=True)
class Dose:
    """
    Приём по расписанию и время отметки, если лекарство выпито
    """

    medicine: MedicineData
    dose_time: time
    taken_at: datetime | None


@dataclass(frozen=True, slots=True)
class MedicineStores:
    """
    Репозитории лекарств и отметок о приёме одной транзакции
    """

    medicines: Medicines
    intakes: Intakes


class NotScheduledError(ValueError):
    """
    Приёма в это время в этот день нет в расписании лекарства
    """


class MedicineService[Session](
    CrudService[Session, MedicineData, CreateMedicine, UpdateMedicine, MedicineFilter, Medicines]
):
    """
    Управление лекарствами и отметками о приёме по расписанию
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], Medicines],
        intakes_factory: Callable[[Session], Intakes],
    ) -> None:
        """
        Сохранить движок и фабрики репозиториев лекарств и отметок
        """
        super().__init__(engine, repository_factory)
        self._stores = UnitOfWork(
            engine,
            lambda session: MedicineStores(repository_factory(session), intakes_factory(session)),
        )

    async def day(self, day: date) -> list[Dose]:
        """
        Приёмы дня по времени и названию с отметками
        """
        async with self._stores() as stores:
            medicines = await stores.medicines.active()
            taken = {
                (intake.medicine_id, intake.dose_time): intake.taken_at
                for intake in await stores.intakes.on_day(day)
            }
        doses = [
            Dose(medicine, dose_time, taken.get((medicine.id_, dose_time)))
            for medicine in medicines
            for dose_time in due_times(medicine, day)
        ]
        return sorted(doses, key=lambda dose: (dose.dose_time, dose.medicine.title))

    async def mark(self, medicine_id: UUID, day: date, dose_time: time, taken: bool) -> Dose | None:
        """
        Отметить приём выпитым или снять отметку; повтор ничего не меняет

        None — лекарства нет. Отметка вне расписания отклоняется: она бы повисла там, где её
        не видно. Снять отметку можно всегда, даже если расписание уже поменялось.
        """
        async with self._stores() as stores:
            medicine = await stores.medicines.get(medicine_id)
            if medicine is None:
                return None
            intakes = stores.intakes
            if not taken:
                await intakes.unmark(medicine_id, day, dose_time)
                return Dose(medicine, dose_time, None)
            if dose_time not in due_times(medicine, day):
                raise NotScheduledError("В это время приём не запланирован")
            intake = await intakes.mark(medicine_id, day, dose_time)
            return Dose(medicine, dose_time, intake.taken_at)


class RecipeService[Session](
    CrudService[Session, RecipeData, CreateRecipe, UpdateRecipe, RecipeFilter, Recipes]
):
    """
    Управление рецептами
    """
