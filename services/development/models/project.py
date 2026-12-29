"""
Описания таблиц разработки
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

from services.development.enums import TaskQueue


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Development
    """


class Project(Base):
    """
    Проект
    """

    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="ck_projects_name_not_blank"),
        CheckConstraint("length(trim(local_path)) > 0", name="ck_projects_local_path_not_blank"),
        {"schema": "development"},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    local_path: Mapped[str] = mapped_column(Text)
    repository: Mapped[str | None] = mapped_column(Text)
    default_branch: Mapped[str] = mapped_column(Text, server_default="main")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    bitrix_groups: Mapped[list["ProjectBitrixGroup"]] = relationship(
        lazy="selectin",
        order_by="ProjectBitrixGroup.group_name",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ProjectBitrixGroup(Base):
    """
    Связь проекта с проектом Битрикс24: один репозиторий может вести несколько проектов
    Битрикс24, а проект Битрикс24 — несколько репозиториев
    """

    __tablename__ = "project_bitrix_groups"
    __table_args__ = (
        CheckConstraint("group_id > 0", name="ck_project_bitrix_groups_group_id_positive"),
        Index("ix_development_project_bitrix_groups_group_id", "group_id"),
        {"schema": "development"},
    )

    project_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("development.projects.id", ondelete="CASCADE"), primary_key=True
    )
    group_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_name: Mapped[str] = mapped_column(Text, server_default="")


TASK_QUEUES_SQL: Final = "queue IN ({})".format(", ".join(f"'{queue}'" for queue in TaskQueue))


class TaskMark(Base):
    """
    Своя отметка очерёдности задачи Битрикс24: хранится только в Octopus
    """

    __tablename__ = "task_marks"
    __table_args__ = (
        CheckConstraint("task_id > 0", name="ck_task_marks_task_id_positive"),
        CheckConstraint(TASK_QUEUES_SQL, name="ck_task_marks_queue"),
        {"schema": "development"},
    )

    task_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    queue: Mapped[str] = mapped_column(String(16))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class TaskDay(Base):
    """
    Свой день работы над задачей Битрикс24: хранится только в Octopus
    """

    __tablename__ = "task_days"
    __table_args__ = (
        CheckConstraint("task_id > 0", name="ck_task_days_task_id_positive"),
        {"schema": "development"},
    )

    task_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    day: Mapped[date] = mapped_column(Date)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
