"""
Описание таблиц дневника
"""

from datetime import date, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    false,
    func,
    text,
    true,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

SCHEMA: Final = "diary"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Diary
    """


class DiaryTemplate(Base):
    """
    Шаблон особой записи: название и набор полей, которые заполняются в каждой записи
    """

    __tablename__ = "templates"
    __table_args__ = (
        Index("ux_templates_name", text("lower(name)"), unique=True),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    name: Mapped[str] = mapped_column(String(100))
    # Поля шаблона по порядку показа: идентификатор, подпись, вид значения и единица
    fields: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, server_default=text("'[]'"))
    # Попадают ли записи по шаблону в «В этот день» и случайные воспоминания
    show_in_memories: Mapped[bool] = mapped_column(Boolean, server_default=false())
    # Засчитываются ли записи по шаблону как активность в ачивках дневника; служебные
    # записи, например о полученных ачивках, не засчитываются
    counts_as_activity: Mapped[bool] = mapped_column(Boolean, server_default=true())
    # Вложение, без которого запись не сохраняется в форме: photo или video
    required_media: Mapped[str | None] = mapped_column(String(10))
    # Вид показа записи: default или quote
    display: Mapped[str] = mapped_column(String(10), server_default=text("'default'"))
    # Шаблон заголовка записи, например «Замер от {дата}»; без него заголовок вводится вручную
    title_pattern: Mapped[str | None] = mapped_column(String(200))
    # Тип записи на следующий день, например крепатура после тренировки; при его удалении
    # напоминание просто перестаёт создаваться
    follow_up_template_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.templates.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class DiaryEntry(Base):
    """
    Запись дневника за календарную дату: обычная или по шаблону со значениями его полей
    """

    __tablename__ = "entries"
    __table_args__ = (
        Index("ix_entries_entry_date", "entry_date"),
        Index("ix_entries_template_id", "template_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    entry_date: Mapped[date] = mapped_column(Date)
    title: Mapped[str | None] = mapped_column(String(200))
    text: Mapped[str | None] = mapped_column(Text)
    # Шаблон с записями нельзя удалить, поэтому значения особой записи не теряют подписей
    template_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.templates.id", ondelete="RESTRICT")
    )
    # Значения полей шаблона по их идентификаторам: число или текст
    # В теле класса имя text занято колонкой, поэтому выражение берётся через псевдоним
    values: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=sql_text("'{}'"))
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
        Index("ix_photos_tags", "tags", postgresql_using="gin"),
        Index("ix_photos_sha256", "sha256"),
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
    # Теги темы фотографии в нижнем регистре; GIN-индекс ускоряет поиск по одному тегу
    tags: Mapped[list[str]] = mapped_column(ARRAY(String(50)), server_default=text("'{}'"))
    # SHA-256 файла: одинаковый файл не сохраняется в один день дважды. У старых фото
    # хеш досчитывается после запуска сервиса, до этого он пуст
    sha256: Mapped[str | None] = mapped_column(String(64))
    # Обложка дня, выбранная вручную; без отметки обложкой дня становится первое фото дня
    day_cover: Mapped[bool] = mapped_column(Boolean, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
