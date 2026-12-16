"""
Таблицы команд и запусков Workflow
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Index, UniqueConstraint, func, literal_column, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """
    Метаданные схемы Workflow
    """


class TaskRecord(Base):
    """
    Команда запуска и отметка о публикации в Redis
    """

    __tablename__ = "tasks"
    __table_args__ = (
        Index("tasks_pending", "created_at", postgresql_where=text("NOT published")),
        UniqueConstraint("run_id", "step_name", name="task_per_run_step"),
        {"schema": "workflow"},
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    published: Mapped[bool] = mapped_column(server_default=text("false"))
    run_id: Mapped[UUID | None] = mapped_column(ForeignKey("workflow.scenarios.id"))
    step_name: Mapped[str | None]


# Индексы прежнего журнала разработки остаются в моделях, пока их не удалит миграция:
# иначе сверка схемы Alembic находит расхождение с базой. В самих индексах выражения
# даны в нормализованной форме Postgres по той же причине.
DEVELOPMENT_RUN = text("definition ->> 'category' = 'development'")
RUN_PROJECT_ID = literal_column("definition -> 'steps' -> 0 -> 'input' ->> 'project_id'")
RUN_BITRIX_TASK_ID = literal_column("definition -> 'steps' -> 0 -> 'input' ->> 'bitrix_task_id'")


class ScenarioRun(Base):
    """
    Определение запуска и прогресс последнего атомарного перехода
    """

    __tablename__ = "scenarios"
    __table_args__ = (
        Index("scenarios_active", "checked_at", postgresql_where=text("active")),
        Index(
            "scenarios_development_created",
            text("created_at DESC"),
            text("id DESC"),
            postgresql_where=DEVELOPMENT_RUN,
        ),
        Index(
            "scenarios_development_project",
            text(
                "((((definition -> 'steps'::text) -> 0) -> 'input'::text) ->> 'project_id'::text)"
            ),
            text("created_at"),
            postgresql_where=DEVELOPMENT_RUN,
        ),
        Index(
            "scenarios_development_task",
            text(
                "((((definition -> 'steps'::text) -> 0) -> 'input'::text)"
                " ->> 'bitrix_task_id'::text)"
            ),
            text("created_at"),
            postgresql_where=DEVELOPMENT_RUN,
        ),
        {"schema": "workflow"},
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB)
    progress: Mapped[dict[str, Any]] = mapped_column(JSONB)
    active: Mapped[bool]
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DevelopmentNotification(Base):
    """
    Таблица прежнего журнала уведомлений о запусках разработки

    Сервис её больше не использует; модель описывает схему, созданную миграциями.
    """

    __tablename__ = "development_notifications"
    __table_args__ = {"schema": "workflow"}

    run_id: Mapped[UUID] = mapped_column(ForeignKey("workflow.scenarios.id"), primary_key=True)
    status: Mapped[str] = mapped_column(primary_key=True)
    attempts: Mapped[int] = mapped_column(server_default=text("0"))
    next_attempt: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
