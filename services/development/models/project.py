"""
Описания таблиц разработки
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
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
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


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
