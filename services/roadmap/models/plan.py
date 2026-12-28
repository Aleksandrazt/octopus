"""
Описание таблиц командного центра и проектов: планы и баги по сервисам или частям
"""

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.roadmap.limits import (
    AREA_LENGTH,
    AREA_TITLE_LENGTH,
    CONTENT_TYPE_LENGTH,
    KIND_LENGTH,
    PROJECT_NAME_LENGTH,
)

SCHEMA: Final = "roadmap"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Roadmap
    """


class Project(Base):
    """
    Проект со своими планами и багами
    """

    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="ck_projects_name_not_blank"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    name: Mapped[str] = mapped_column(String(PROJECT_NAME_LENGTH))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProjectArea(Base):
    """
    Своя часть проекта; записи ссылаются на неё в tasks.area по UUID без дефисов
    """

    __tablename__ = "project_areas"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_project_areas_title_not_blank"),
        Index("ix_project_areas_project_position", "project_id", "position"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    project_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.projects.id", ondelete="CASCADE")
    )
    title: Mapped[str] = mapped_column(String(AREA_TITLE_LENGTH))
    position: Mapped[int] = mapped_column(Integer, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Task(Base):
    """
    Пункт плана или баг; чем меньше position, тем выше и важнее запись

    Без проекта запись относится к командному центру «Осьминога».
    """

    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint("length(trim(text)) > 0", name="ck_tasks_text_not_blank"),
        Index("ix_tasks_kind_area_position", "kind", "area", "position"),
        Index("ix_tasks_project_id", "project_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    project_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.projects.id", ondelete="CASCADE", name="fk_tasks_project_id")
    )
    kind: Mapped[str] = mapped_column(String(KIND_LENGTH))
    area: Mapped[str] = mapped_column(String(AREA_LENGTH))
    text: Mapped[str] = mapped_column(Text)
    done: Mapped[bool] = mapped_column(Boolean, server_default="false")
    position: Mapped[int] = mapped_column(Integer, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class TaskImage(Base):
    """
    Скриншот записи, например бага; файл хранится по UUID изображения
    """

    __tablename__ = "task_images"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_task_images_size_positive"),
        CheckConstraint("position >= 0", name="ck_task_images_position_not_negative"),
        # Место не уникально: перенос данных принял бы разные скриншоты двух стендов за один
        Index("ix_task_images_task_position", "task_id", "position"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    task_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.tasks.id", ondelete="CASCADE")
    )
    content_type: Mapped[str] = mapped_column(String(CONTENT_TYPE_LENGTH))
    size: Mapped[int] = mapped_column(Integer)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
