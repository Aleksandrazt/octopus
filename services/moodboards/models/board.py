"""
Описание таблиц папок и мудбордов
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
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

SCHEMA: Final = "moodboards"
TITLE_LENGTH: Final = 300
NOTES_LENGTH: Final = 20_000
FOLDER_TITLE_LENGTH: Final = 200
FOLDER_DESCRIPTION_LENGTH: Final = 5000
CONTENT_TYPE_LENGTH: Final = 50
SHA256_LENGTH: Final = 64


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
    Общая декларативная модель таблиц Moodboards
    """


class Folder(Base):
    """
    Папка мудбордов по теме
    """

    __tablename__ = "folders"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_folders_title_not_blank"),
        CheckConstraint("position >= 0", name="ck_folders_position_not_negative"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(FOLDER_TITLE_LENGTH))
    description: Mapped[str] = mapped_column(Text, server_default="")
    # Позиция трекера, которой посвящена папка; без внешнего ключа, как и у мудборда
    tracker_item_id: Mapped[UUID | None] = mapped_column(Uuid)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = created_at_column()
    updated_at: Mapped[datetime] = updated_at_column()


class Board(Base):
    """
    Мудборд: одна картинка с названием. Файл хранится по UUID мудборда
    """

    __tablename__ = "boards"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_boards_title_not_blank"),
        CheckConstraint("size > 0", name="ck_boards_size_positive"),
        CheckConstraint("position >= 0", name="ck_boards_position_not_negative"),
        Index("ix_boards_folder_id", "folder_id", "position"),
        Index("ix_boards_tracker_item_id", "tracker_item_id"),
        Index("ix_boards_sha256", "sha256"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    notes: Mapped[str] = mapped_column(Text, server_default="")
    # Без папки мудборд лежит в общем списке «Без папки»
    folder_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.folders.id", ondelete="SET NULL")
    )
    # Место среди мудбордов той же папки
    position: Mapped[int] = mapped_column(Integer)
    # Позиция трекера, по которой собран мудборд. Это UUID чужого сервиса, поэтому без
    # внешнего ключа: позицию могли удалить, и ссылку проверяет тот, кто её показывает
    tracker_item_id: Mapped[UUID | None] = mapped_column(Uuid)
    # День, когда мудборд сделан: при переносе из дневника он раньше created_at
    made_on: Mapped[date | None] = mapped_column(Date)
    content_type: Mapped[str] = mapped_column(String(CONTENT_TYPE_LENGTH))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(SHA256_LENGTH))
    created_at: Mapped[datetime] = created_at_column()
    updated_at: Mapped[datetime] = updated_at_column()
