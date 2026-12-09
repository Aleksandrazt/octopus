"""
Описание таблиц дневника
"""

from datetime import date, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

SCHEMA: Final = "diary"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Diary
    """


class DiaryEntry(Base):
    """
    Запись дневника за календарную дату
    """

    __tablename__ = "entries"
    __table_args__ = (
        Index("ix_entries_entry_date", "entry_date"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    entry_date: Mapped[date] = mapped_column(Date)
    title: Mapped[str | None] = mapped_column(String(200))
    text: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Фотографии нужны при каждом чтении записи, поэтому загружаются вместе с ней
    photos: Mapped[list["DiaryPhoto"]] = relationship(
        lazy="selectin",
        order_by="DiaryPhoto.position",
        passive_deletes=True,
    )


class DiaryPhoto(Base):
    """
    Метаданные фотографии записи; файл хранится по UUID фотографии
    """

    __tablename__ = "photos"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_photos_size_positive"),
        CheckConstraint("position >= 0", name="ck_photos_position_not_negative"),
        Index("ix_photos_entry_id", "entry_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    entry_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.entries.id", ondelete="CASCADE")
    )
    content_type: Mapped[str] = mapped_column(String(50))
    size: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
