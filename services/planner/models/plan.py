"""
Описание таблиц дел на день, регулярных дел, пропусков их повторений, заготовок и событий календаря
"""

from datetime import date, datetime, time
from typing import Final
from uuid import UUID

from sqlalchemy import (
    ARRAY,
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
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.common.db.types import pg_enum
from services.planner.enums import Frequency, PlanSource

SCHEMA: Final = "planner"
# Apple ID — адрес почты, имя часового пояса IANA короче 64 символов
ACCOUNT_LENGTH: Final = 320
ZONE_LENGTH: Final = 64
TITLE_LENGTH: Final = 200
SOURCE_REF_LENGTH: Final = 200
TITLE_NOT_BLANK: Final = "length(trim(title)) > 0"
# Конец без начала не имеет смысла, а конец раньше начала — опечатка
TIME_ORDER: Final = "end_time IS NULL OR (start_time IS NOT NULL AND end_time > start_time)"
MAX_EVERY: Final = 365


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Planner
    """


class Routine(Base):
    """
    Регулярное дело: появляется в плане по правилу повторения, пока его не удалят
    """

    __tablename__ = "routines"
    __table_args__ = (
        CheckConstraint(TITLE_NOT_BLANK, name="ck_routines_title_not_blank"),
        CheckConstraint(TIME_ORDER, name="ck_routines_time_order"),
        CheckConstraint(f"every BETWEEN 1 AND {MAX_EVERY}", name="ck_routines_every_range"),
        CheckConstraint(
            "end_date IS NULL OR end_date >= start_date", name="ck_routines_date_order"
        ),
        CheckConstraint(
            "frequency <> 'weekly' OR cardinality(weekdays) > 0",
            name="ck_routines_weekly_has_days",
        ),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    notes: Mapped[str | None] = mapped_column(Text)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    frequency: Mapped[Frequency] = mapped_column(pg_enum(Frequency, "routine_frequency", SCHEMA))
    every: Mapped[int] = mapped_column(SmallInteger, server_default="1")
    # Дни недели по ISO: 1 — понедельник, 7 — воскресенье; нужны только для недельного повтора
    weekdays: Mapped[list[int]] = mapped_column(
        ARRAY(SmallInteger), server_default=text("'{}'::smallint[]")
    )
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


DIARY_REMINDER_INDEX: Final = "uq_items_diary_reminder_day"
DIARY_REMINDER_WHERE: Final = "source = 'diary'"


class PlanItem(Base):
    """
    Дело на конкретный день, со временем или без
    """

    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint(TITLE_NOT_BLANK, name="ck_items_title_not_blank"),
        CheckConstraint(TIME_ORDER, name="ck_items_time_order"),
        # Повторение регулярного дела появляется в дне не больше одного раза
        UniqueConstraint("routine_id", "day", name="uq_items_routine_day"),
        # Напоминание дневника с одной ссылкой появляется в дне не больше одного раза
        Index(
            DIARY_REMINDER_INDEX,
            "day",
            "source_ref",
            unique=True,
            postgresql_where=text(DIARY_REMINDER_WHERE),
        ),
        Index("ix_items_day", "day"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    day: Mapped[date] = mapped_column(Date)
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    notes: Mapped[str | None] = mapped_column(Text)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    done: Mapped[bool] = mapped_column(Boolean, server_default="false")
    position: Mapped[int] = mapped_column(Integer, server_default="0")
    source: Mapped[PlanSource] = mapped_column(
        pg_enum(PlanSource, "plan_source", SCHEMA), server_default=PlanSource.MANUAL.value
    )
    # Идентификатор позиции трекера или публикации, из которой взято дело
    source_ref: Mapped[str | None] = mapped_column(String(SOURCE_REF_LENGTH))
    routine_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.routines.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Template(Base):
    """
    Своя заготовка дела, которую можно быстро добавить в любой день
    """

    __tablename__ = "templates"
    __table_args__ = (
        CheckConstraint(TITLE_NOT_BLANK, name="ck_templates_title_not_blank"),
        CheckConstraint(TIME_ORDER, name="ck_templates_time_order"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    notes: Mapped[str | None] = mapped_column(Text)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RoutineSkip(Base):
    """
    День, из которого повторение регулярного дела убрали или перенесли
    """

    __tablename__ = "routine_skips"
    __table_args__ = ({"schema": SCHEMA},)

    routine_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.routines.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)


class CalendarDaySnapshot(Base):
    """
    События дня из календаря Apple, полученные при первом открытии дня или ручном синке
    """

    __tablename__ = "calendar_days"
    __table_args__ = {"schema": SCHEMA}

    account: Mapped[str] = mapped_column(String(ACCOUNT_LENGTH), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    zone: Mapped[str] = mapped_column(String(ZONE_LENGTH), primary_key=True)
    events: Mapped[list[dict[str, object]]] = mapped_column(JSONB)
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
