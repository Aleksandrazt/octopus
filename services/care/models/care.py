"""
Описание таблиц ухода за кожей, приёма лекарств, рецептов и назначений врача
"""

from datetime import date, datetime, time
from typing import Any, Final
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from services.care.enums import CarePeriod, MedicineKind
from services.common.db.types import pg_enum

SCHEMA: Final = "care"
TITLE_LENGTH: Final = 200
PURPOSE_LENGTH: Final = 100
DOSE_LENGTH: Final = 200
DOCTOR_LENGTH: Final = 200
CONTENT_TYPE_LENGTH: Final = 50


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Care
    """


class Timestamped:
    """
    Время создания и последнего изменения записи
    """

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


def uuid_key() -> Mapped[UUID]:
    """
    Первичный ключ UUID, который выдаёт база
    """
    return mapped_column("id", Uuid, primary_key=True, server_default=func.gen_random_uuid())


class SkinStep(Base):
    """
    Шаг ухода за кожей в день недели утром или вечером
    """

    __tablename__ = "skin_steps"
    __table_args__ = (
        CheckConstraint("weekday BETWEEN 1 AND 7", name="ck_skin_steps_weekday"),
        CheckConstraint("length(trim(title)) > 0", name="ck_skin_steps_title_not_blank"),
        CheckConstraint("position >= 0", name="ck_skin_steps_position_not_negative"),
        UniqueConstraint("weekday", "period", "position", name="uq_skin_steps_slot_position"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = uuid_key()
    weekday: Mapped[int] = mapped_column(SmallInteger)
    period: Mapped[CarePeriod] = mapped_column(pg_enum(CarePeriod, "care_period", SCHEMA))
    position: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    # Выделенный шаг: особое средство этого дня, например ретинол или патчи
    accent: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("false"))


class SkinProduct(Timestamped, Base):
    """
    Средство ухода за кожей
    """

    __tablename__ = "skin_products"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_skin_products_title_not_blank"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = uuid_key()
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    purpose: Mapped[str | None] = mapped_column(String(PURPOSE_LENGTH))
    notes: Mapped[str | None] = mapped_column(Text)
    in_use: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("true"))


class Medicine(Timestamped, Base):
    """
    Витамин, добавка или лекарство с расписанием приёма
    """

    __tablename__ = "medicines"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_medicines_title_not_blank"),
        CheckConstraint(
            "starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on",
            name="ck_medicines_course_order",
        ),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = uuid_key()
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    kind: Mapped[MedicineKind] = mapped_column(
        pg_enum(MedicineKind, "medicine_kind", SCHEMA), server_default=MedicineKind.VITAMIN.value
    )
    dose: Mapped[str | None] = mapped_column(String(DOSE_LENGTH))
    notes: Mapped[str | None] = mapped_column(Text)
    # Время приёмов за день по возрастанию
    times: Mapped[list[time]] = mapped_column(ARRAY(Time), server_default=sql_text("'{}'"))
    # Дни недели ISO (1 — понедельник); пусто — каждый день
    weekdays: Mapped[list[int]] = mapped_column(
        ARRAY(SmallInteger), server_default=sql_text("'{}'::smallint[]")
    )
    starts_on: Mapped[date | None] = mapped_column(Date)
    ends_on: Mapped[date | None] = mapped_column(Date)
    active: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("true"))


class Intake(Base):
    """
    Отметка о приёме: в какой день и в какое время по расписанию лекарство выпито
    """

    __tablename__ = "intakes"
    __table_args__ = (
        UniqueConstraint("medicine_id", "day", "dose_time", name="uq_intakes_dose"),
        Index("ix_intakes_day", "day"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = uuid_key()
    medicine_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.medicines.id", ondelete="CASCADE")
    )
    day: Mapped[date] = mapped_column(Date)
    dose_time: Mapped[time] = mapped_column(Time)
    taken_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Recipe(Timestamped, Base):
    """
    Рецепт: продукты и пошаговая инструкция
    """

    __tablename__ = "recipes"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_recipes_title_not_blank"),
        CheckConstraint("servings IS NULL OR servings > 0", name="ck_recipes_servings_positive"),
        CheckConstraint(
            "cook_minutes IS NULL OR cook_minutes > 0", name="ck_recipes_cook_minutes_positive"
        ),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = uuid_key()
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    description: Mapped[str | None] = mapped_column(Text)
    servings: Mapped[int | None] = mapped_column(SmallInteger)
    cook_minutes: Mapped[int | None] = mapped_column(Integer)
    # Продукты по порядку: [{"name": "Мука", "amount": "200 г"}]
    ingredients: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=sql_text("'[]'::jsonb")
    )
    # Шаги инструкции по порядку
    steps: Mapped[list[str]] = mapped_column(JSONB, server_default=sql_text("'[]'::jsonb"))


class Prescription(Timestamped, Base):
    """
    Назначение врача: что лечить, кто и когда назначил и что делать
    """

    __tablename__ = "prescriptions"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_prescriptions_title_not_blank"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = uuid_key()
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    doctor: Mapped[str | None] = mapped_column(String(DOCTOR_LENGTH))
    issued_on: Mapped[date] = mapped_column(Date)
    instructions: Mapped[str | None] = mapped_column(Text)
    # Фотографии нужны при каждом чтении назначения, поэтому загружаются вместе с ним
    images: Mapped[list["PrescriptionImage"]] = relationship(
        lazy="selectin",
        order_by=lambda: (PrescriptionImage.position, PrescriptionImage.created_at),
        passive_deletes=True,
    )


class PrescriptionImage(Base):
    """
    Фотография бумажного назначения; файл хранится по UUID фотографии
    """

    __tablename__ = "prescription_images"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_prescription_images_size_positive"),
        CheckConstraint("position >= 0", name="ck_prescription_images_position_not_negative"),
        # Место не уникально: перенос данных принял бы разные фото двух стендов за одно
        Index("ix_prescription_images_position", "prescription_id", "position"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    prescription_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.prescriptions.id", ondelete="CASCADE")
    )
    content_type: Mapped[str] = mapped_column(String(CONTENT_TYPE_LENGTH))
    size: Mapped[int] = mapped_column(Integer)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
