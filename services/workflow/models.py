"""
Модель одношагового запуска Workflow
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, Index, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """
    Метаданные схемы Workflow
    """


class Run(Base):
    """
    Команда запуска и отметка о публикации в Redis
    """

    __tablename__ = "tasks"
    __table_args__ = (
        Index("tasks_pending", "created_at", postgresql_where=text("NOT published")),
        {"schema": "workflow"},
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    payload: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    published: Mapped[bool] = mapped_column(server_default=text("false"))
