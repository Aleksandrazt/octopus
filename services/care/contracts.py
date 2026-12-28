"""
Контракты хранения, нужные сценариям Care
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any, Protocol
from uuid import UUID

from services.care.enums import CarePeriod, MedicineKind
from services.care.schema.medicine import CreateMedicine, MedicineFilter, UpdateMedicine
from services.care.schema.prescription import (
    CreatePrescription,
    ImageSlot,
    PrescriptionFilter,
    UpdatePrescription,
)
from services.care.schema.recipe import CreateRecipe, RecipeFilter, UpdateRecipe
from services.care.schema.skin import CreateProduct, ProductFilter, StepInput, UpdateProduct
from services.common.crud import CrudStore


class SkinStepData(Protocol):
    """
    Шаг ухода за кожей независимо от способа хранения
    """

    id_: UUID
    weekday: int
    period: CarePeriod
    position: int
    title: str
    accent: bool


class SkinSteps(Protocol):
    """
    Операции хранения расписания ухода за кожей
    """

    async def ordered(self, weekday: int | None = None) -> Sequence[SkinStepData]:
        """
        Шаги дня недели или всей недели по дню, времени ухода и порядку
        """
        ...

    async def replace(
        self, weekday: int, period: CarePeriod, steps: Sequence[StepInput]
    ) -> Sequence[SkinStepData]:
        """
        Заменить шаги одного ухода и вернуть новые по порядку
        """
        ...


class ProductData(Protocol):
    """
    Средство ухода независимо от способа хранения
    """

    id_: UUID
    title: str
    purpose: str | None
    notes: str | None
    in_use: bool
    created_at: datetime
    updated_at: datetime


class Products(CrudStore[ProductData, CreateProduct, UpdateProduct, ProductFilter], Protocol):
    """
    Операции хранения средств ухода
    """


class MedicineData(Protocol):
    """
    Лекарство с расписанием приёма независимо от способа хранения
    """

    id_: UUID
    title: str
    kind: MedicineKind
    dose: str | None
    notes: str | None
    times: Sequence[time]
    weekdays: Sequence[int]
    starts_on: date | None
    ends_on: date | None
    active: bool
    created_at: datetime
    updated_at: datetime


class Medicines(CrudStore[MedicineData, CreateMedicine, UpdateMedicine, MedicineFilter], Protocol):
    """
    Операции хранения лекарств
    """

    async def active(self) -> Sequence[MedicineData]:
        """
        Лекарства, которые сейчас принимаются, по названию
        """
        ...


class IntakeData(Protocol):
    """
    Отметка о приёме независимо от способа хранения
    """

    medicine_id: UUID
    day: date
    dose_time: time
    taken_at: datetime


class Intakes(Protocol):
    """
    Операции хранения отметок о приёме
    """

    async def on_day(self, day: date) -> Sequence[IntakeData]:
        """
        Отметки дня
        """
        ...

    async def mark(self, medicine_id: UUID, day: date, dose_time: time) -> IntakeData:
        """
        Отметить приём; повторная отметка возвращает первую
        """
        ...

    async def unmark(self, medicine_id: UUID, day: date, dose_time: time) -> None:
        """
        Снять отметку приёма, если она была
        """
        ...


class RecipeData(Protocol):
    """
    Рецепт независимо от способа хранения
    """

    id_: UUID
    title: str
    description: str | None
    servings: int | None
    cook_minutes: int | None
    ingredients: Sequence[dict[str, Any]]
    steps: Sequence[str]
    created_at: datetime
    updated_at: datetime


class Recipes(CrudStore[RecipeData, CreateRecipe, UpdateRecipe, RecipeFilter], Protocol):
    """
    Операции хранения рецептов
    """


class PrescriptionImageData(Protocol):
    """
    Фотография назначения независимо от способа хранения
    """

    id_: UUID
    content_type: str
    size: int


class PrescriptionData(Protocol):
    """
    Назначение врача независимо от способа хранения
    """

    id_: UUID
    title: str
    doctor: str | None
    issued_on: date
    instructions: str | None
    images: Sequence[PrescriptionImageData]
    created_at: datetime
    updated_at: datetime


class Prescriptions(
    CrudStore[PrescriptionData, CreatePrescription, UpdatePrescription, PrescriptionFilter],
    Protocol,
):
    """
    Операции хранения назначений
    """

    async def lock(self, prescription_ids: Sequence[UUID]) -> None:
        """
        Заблокировать назначения до конца транзакции, чтобы к ним не добавляли фотографии
        """
        ...

    async def image_ids(self, prescription_ids: Sequence[UUID]) -> Sequence[UUID]:
        """
        Фотографии указанных назначений
        """
        ...


class PrescriptionImages(Protocol):
    """
    Операции хранения метаданных фотографий
    """

    async def lock_owner(self, owner_id: UUID) -> bool:
        """
        Заблокировать назначение до конца транзакции и сообщить, есть ли оно
        """
        ...

    async def next_position(self, owner_id: UUID) -> int:
        """
        Место для новой фотографии в конце назначения
        """
        ...

    async def create(self, record: ImageSlot) -> PrescriptionImageData:
        """
        Записать фотографию на её место
        """
        ...

    async def get(self, image_id: UUID) -> PrescriptionImageData | None:
        """
        Прочитать метаданные фотографии
        """
        ...

    async def delete_many(self, image_ids: Sequence[UUID]) -> int:
        """
        Удалить фотографии и вернуть их количество
        """
        ...


@dataclass(frozen=True, slots=True)
class PrescriptionStores:
    """
    Репозитории назначений и фотографий одной транзакции
    """

    prescriptions: Prescriptions
    images: PrescriptionImages
