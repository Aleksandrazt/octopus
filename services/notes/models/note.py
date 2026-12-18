"""
Описание таблиц папок, записей (заметок, идей, долгосрочных планов) и шагов
"""

from datetime import date, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Computed,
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
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import ARRAY, TSVECTOR
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from services.common.db.types import pg_enum
from services.notes.enums import GoalStatus, Horizon, NoteKind

SCHEMA: Final = "notes"
FOLDER_NAME_LENGTH: Final = 100
TITLE_LENGTH: Final = 200
TAG_LENGTH: Final = 50
STEP_TEXT_LENGTH: Final = 500
# Длина текста записи: поисковый tsvector PostgreSQL не вмещает больше 1 МБ
BODY_LENGTH: Final = 100_000
# Словарь полнотекстового поиска: русская морфология находит другие формы слова
SEARCH_CONFIG: Final = "russian"
# Заголовок весит больше текста, чтобы совпадение в нём было заметнее
SEARCH_VECTOR_EXPRESSION: Final = (
    f"setweight(to_tsvector('{SEARCH_CONFIG}', coalesce(title, '')), 'A') || "
    f"setweight(to_tsvector('{SEARCH_CONFIG}', body), 'B')"
)
HAS_CONTENT: Final = "length(trim(coalesce(title, ''))) > 0 OR length(trim(body)) > 0"
# Поля плана имеют смысл только у цели, а у цели всегда есть состояние
GOAL_FIELDS_ONLY_FOR_GOAL: Final = (
    "kind = 'goal' OR (goal_status IS NULL AND horizon IS NULL AND target_date IS NULL)"
)
GOAL_HAS_STATUS: Final = "kind <> 'goal' OR goal_status IS NOT NULL"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Notes
    """


class Folder(Base):
    """
    Папка записей; записи без папки лежат во «Входящих»
    """

    __tablename__ = "folders"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="ck_folders_name_not_blank"),
        Index("uq_folders_name", func.lower(sql_text("name")), unique=True),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    name: Mapped[str] = mapped_column(String(FOLDER_NAME_LENGTH))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Note(Base):
    """
    Запись: заметка, идея или долгосрочный план с шагами
    """

    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint(
            "title IS NULL OR length(trim(title)) > 0", name="ck_items_title_not_blank"
        ),
        CheckConstraint(HAS_CONTENT, name="ck_items_has_content"),
        CheckConstraint(GOAL_FIELDS_ONLY_FOR_GOAL, name="ck_items_goal_fields_only_for_goal"),
        CheckConstraint(GOAL_HAS_STATUS, name="ck_items_goal_has_status"),
        Index("ix_items_folder_id", "folder_id"),
        Index("ix_items_tags", "tags", postgresql_using="gin"),
        Index("ix_items_search_vector", "search_vector", postgresql_using="gin"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    kind: Mapped[NoteKind] = mapped_column(
        pg_enum(NoteKind, "note_kind", SCHEMA), server_default=NoteKind.NOTE.value
    )
    title: Mapped[str | None] = mapped_column(String(TITLE_LENGTH))
    body: Mapped[str] = mapped_column(Text, server_default="")
    folder_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.folders.id", ondelete="SET NULL")
    )
    tags: Mapped[list[str]] = mapped_column(
        ARRAY(String(TAG_LENGTH)), server_default=sql_text("'{}'")
    )
    pinned: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("false"))
    archived: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("false"))
    # Отметка «взять в план дня»: ставится вручную, Planner показывает такие записи в подсказках
    day_plan: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("false"))
    goal_status: Mapped[GoalStatus | None] = mapped_column(
        pg_enum(GoalStatus, "goal_status", SCHEMA)
    )
    horizon: Mapped[Horizon | None] = mapped_column(pg_enum(Horizon, "goal_horizon", SCHEMA))
    target_date: Mapped[date | None] = mapped_column(Date)
    # Заготовка поста в Publications, созданная из записи
    publication_id: Mapped[UUID | None] = mapped_column(Uuid)
    search_vector: Mapped[str] = mapped_column(
        TSVECTOR, Computed(SEARCH_VECTOR_EXPRESSION, persisted=True)
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Шаги нужны при каждом чтении записи, поэтому загружаются вместе с ней
    steps: Mapped[list["Step"]] = relationship(
        lazy="selectin",
        order_by=lambda: (Step.position, Step.created_at),
        passive_deletes=True,
    )


class Step(Base):
    """
    Шаг записи: пункт чеклиста цели, который можно отдельно отметить для плана дня
    """

    __tablename__ = "steps"
    __table_args__ = (
        CheckConstraint("length(trim(text)) > 0", name="ck_steps_text_not_blank"),
        Index("ix_steps_note_id", "note_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    note_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE")
    )
    text: Mapped[str] = mapped_column(String(STEP_TEXT_LENGTH))
    done: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("false"))
    day_plan: Mapped[bool] = mapped_column(Boolean, server_default=sql_text("false"))
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
