"""
Описание таблиц планов проекта: части, разделы, пункты и карта этапов
"""

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.common.db.types import pg_enum
from services.roadmap.enums import ItemPriority, ItemStatus
from services.roadmap.limits import STAGE_FIELD_LENGTH, TITLE_LENGTH

SCHEMA: Final = "roadmap"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Roadmap
    """


class Timestamps:
    """
    Время создания и последнего изменения записи
    """

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Part(Timestamps, Base):
    """
    Часть плана второго уровня, например «Что сделано» или «Планы развития»
    """

    __tablename__ = "parts"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_parts_title_not_blank"),
        UniqueConstraint("title", name="uq_parts_title"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    position: Mapped[int] = mapped_column(Integer, server_default="0")


class Section(Timestamps, Base):
    """
    Раздел части с пунктами
    """

    __tablename__ = "sections"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_sections_title_not_blank"),
        UniqueConstraint("part_id", "title", name="uq_sections_part_title"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    part_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.parts.id", ondelete="CASCADE")
    )
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    position: Mapped[int] = mapped_column(Integer, server_default="0")


class Item(Timestamps, Base):
    """
    Пункт плана с состоянием и приоритетом
    """

    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint("length(trim(text)) > 0", name="ck_items_text_not_blank"),
        Index("ix_items_section_position", "section_id", "position"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    section_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.sections.id", ondelete="CASCADE")
    )
    text: Mapped[str] = mapped_column(Text)
    status: Mapped[ItemStatus] = mapped_column(
        pg_enum(ItemStatus, "item_status", SCHEMA), server_default=ItemStatus.PLANNED.value
    )
    priority: Mapped[ItemPriority | None] = mapped_column(
        pg_enum(ItemPriority, "item_priority", SCHEMA)
    )
    position: Mapped[int] = mapped_column(Integer, server_default="0")


class Stage(Base):
    """
    Строка карты этапов
    """

    __tablename__ = "stages"
    __table_args__ = ({"schema": SCHEMA},)

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(STAGE_FIELD_LENGTH))
    status: Mapped[str] = mapped_column(String(STAGE_FIELD_LENGTH))
    result: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer, server_default="0")
