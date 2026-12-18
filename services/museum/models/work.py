"""
Описание таблиц работ, их изображений, залов и развески работ по залам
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
    SmallInteger,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from services.common.db.types import pg_enum
from services.museum.enums import WorkKind
from services.museum.era import MAX_CENTURY, MIN_CENTURY

SCHEMA: Final = "museum"
TITLE_LENGTH: Final = 300
AUTHOR_LENGTH: Final = 200
ERA_LENGTH: Final = 100
PLACE_LENGTH: Final = 300
TAG_LENGTH: Final = 50
NOTES_LENGTH: Final = 20_000
CAPTION_LENGTH: Final = 1000
HALL_TITLE_LENGTH: Final = 200
HALL_DESCRIPTION_LENGTH: Final = 5000
CONTENT_TYPE_LENGTH: Final = 50
CENTURY_IN_RANGE: Final = (
    f"century IS NULL OR (century BETWEEN {MIN_CENTURY} AND {MAX_CENTURY} AND century <> 0)"
)


def not_blank(column: str, table: str) -> CheckConstraint:
    """
    Ограничение «строка не пустая и не из одних пробелов»
    """
    return CheckConstraint(f"length(trim({column})) > 0", name=f"ck_{table}_{column}_not_blank")


def optional_not_blank(column: str, table: str) -> CheckConstraint:
    """
    Ограничение «строки нет или она не пустая»
    """
    return CheckConstraint(
        f"{column} IS NULL OR length(trim({column})) > 0", name=f"ck_{table}_{column}_not_blank"
    )


def created_at_column() -> Mapped[datetime]:
    """
    Время создания строки
    """
    return mapped_column(DateTime(timezone=True), server_default=func.now())


def updated_at_column() -> Mapped[datetime]:
    """
    Время последнего изменения строки
    """
    return mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Museum
    """


class Work(Base):
    """
    Работа в личном музее: картина, фотография, рисунок, скульптура или другое
    """

    __tablename__ = "works"
    __table_args__ = (
        not_blank("title", "works"),
        optional_not_blank("author", "works"),
        optional_not_blank("era", "works"),
        optional_not_blank("seen_at", "works"),
        CheckConstraint(CENTURY_IN_RANGE, name="ck_works_century_in_range"),
        Index("ix_works_author", func.lower(sql_text("author"))),
        Index("ix_works_tags", "tags", postgresql_using="gin"),
        Index("ix_works_century", "century"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    author: Mapped[str | None] = mapped_column(String(AUTHOR_LENGTH))
    kind: Mapped[WorkKind] = mapped_column(
        pg_enum(WorkKind, "work_kind", SCHEMA), server_default=WorkKind.PAINTING.value
    )
    # Год или эпоха как записала пользовательница: «1889», «XVII век», «ок. 1503»
    era: Mapped[str | None] = mapped_column(String(ERA_LENGTH))
    # Век, вычисленный из era при сохранении: по нему работы группируются
    century: Mapped[int | None] = mapped_column(SmallInteger)
    seen_at: Mapped[str | None] = mapped_column(String(PLACE_LENGTH))
    seen_on: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str] = mapped_column(Text, server_default="")
    tags: Mapped[list[str]] = mapped_column(
        ARRAY(String(TAG_LENGTH)), server_default=sql_text("'{}'")
    )
    created_at: Mapped[datetime] = created_at_column()
    updated_at: Mapped[datetime] = updated_at_column()
    # Изображения и залы нужны при каждом чтении работы, поэтому загружаются вместе с ней
    images: Mapped[list["WorkImage"]] = relationship(
        lazy="selectin",
        order_by=lambda: (WorkImage.position, WorkImage.created_at),
        passive_deletes=True,
    )
    hall_links: Mapped[list["HallWork"]] = relationship(lazy="selectin", passive_deletes=True)

    @property
    def hall_ids(self) -> list[UUID]:
        """
        Залы, в которых висит работа
        """
        return [link.hall_id for link in self.hall_links]


class WorkImage(Base):
    """
    Изображение работы; первое по порядку — обложка. Файл хранится по UUID изображения
    """

    __tablename__ = "work_images"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_work_images_size_positive"),
        CheckConstraint("position >= 0", name="ck_work_images_position_not_negative"),
        Index("ix_work_images_work_id", "work_id", "position"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    work_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.works.id", ondelete="CASCADE")
    )
    content_type: Mapped[str] = mapped_column(String(CONTENT_TYPE_LENGTH))
    size: Mapped[int] = mapped_column(Integer)
    position: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str | None] = mapped_column(String(CAPTION_LENGTH))
    created_at: Mapped[datetime] = created_at_column()


class Hall(Base):
    """
    Зал-подборка личного музея
    """

    __tablename__ = "halls"
    __table_args__ = (
        not_blank("title", "halls"),
        CheckConstraint("position >= 0", name="ck_halls_position_not_negative"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(HALL_TITLE_LENGTH))
    description: Mapped[str] = mapped_column(Text, server_default="")
    # Работа-обложка зала; без неё обложкой служит первая работа зала
    cover_work_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.works.id", ondelete="SET NULL")
    )
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = created_at_column()
    updated_at: Mapped[datetime] = updated_at_column()


class HallWork(Base):
    """
    Работа в зале: место в развеске и подпись именно в этом зале
    """

    __tablename__ = "hall_works"
    __table_args__ = (
        CheckConstraint("position >= 0", name="ck_hall_works_position_not_negative"),
        optional_not_blank("caption", "hall_works"),
        Index("ix_hall_works_work_id", "work_id"),
        {"schema": SCHEMA},
    )

    hall_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.halls.id", ondelete="CASCADE"), primary_key=True
    )
    work_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.works.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str | None] = mapped_column(String(CAPTION_LENGTH))
    created_at: Mapped[datetime] = created_at_column()
