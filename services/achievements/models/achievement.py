"""
Описание таблицы ачивок разделов
"""

from datetime import date, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.common.achievements.schema import (
    CODE_LENGTH,
    DESCRIPTION_LENGTH,
    ICON_LENGTH,
    TITLE_LENGTH,
)

SCHEMA: Final = "achievements"
SOURCE_LENGTH: Final = 50


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Achievements
    """


class AchievementRecord(Base):
    """
    Ачивка раздела: последний известный прогресс и дата получения

    Название и описание хранятся копией: открытая ачивка остаётся на странице, даже
    если раздел отключили. Пара раздел и код — ключ ачивки.
    """

    __tablename__ = "achievements"
    __table_args__ = (
        UniqueConstraint("source", "code", name="uq_achievements_source_code"),
        CheckConstraint("goal > 0", name="ck_achievements_goal_positive"),
        CheckConstraint("progress >= 0", name="ck_achievements_progress_not_negative"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    source: Mapped[str] = mapped_column(String(SOURCE_LENGTH))
    code: Mapped[str] = mapped_column(String(CODE_LENGTH))
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    description: Mapped[str] = mapped_column(String(DESCRIPTION_LENGTH))
    icon: Mapped[str] = mapped_column(String(ICON_LENGTH))
    goal: Mapped[int] = mapped_column(Integer)
    progress: Mapped[int] = mapped_column(Integer)
    # День получения в часовом поясе ACHIEVEMENTS_TIMEZONE; NULL — ачивка ещё закрыта
    unlocked_on: Mapped[date | None] = mapped_column(Date)
    # Запись о получении в дневнике; NULL у открытой ачивки — запись ещё не сделана
    diary_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
