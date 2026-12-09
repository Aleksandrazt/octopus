"""
Описание таблиц публикаций, иллюстраций и AI-проверок
"""

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    BigInteger,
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
from sqlalchemy import (
    text as sql_text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from services.common.ai.base import AIProvider
from services.common.db.types import pg_enum
from services.publications.enums import ParseMode, PublicationStatus, ReviewKind, ReviewMode

SCHEMA: Final = "publications"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Publications
    """


class Publication(Base):
    """
    Публикация и идентификаторы её отложенных сообщений в Telegram
    """

    __tablename__ = "publications"
    __table_args__ = (
        Index("ix_publications_status", "status"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str | None] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(Text)
    parse_mode: Mapped[ParseMode] = mapped_column(
        pg_enum(ParseMode, "parse_mode", SCHEMA), server_default=ParseMode.HTML.value
    )
    status: Mapped[PublicationStatus] = mapped_column(
        pg_enum(PublicationStatus, "publication_status", SCHEMA),
        server_default=PublicationStatus.DRAFT.value,
    )
    channel_id: Mapped[int | None] = mapped_column(BigInteger)
    publish_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    text_message_id: Mapped[int | None] = mapped_column(BigInteger)
    media_message_ids: Mapped[list[int]] = mapped_column(
        ARRAY(BigInteger), server_default=sql_text("'{}'")
    )
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Иллюстрации нужны при каждом чтении публикации, поэтому загружаются вместе с ней
    illustrations: Mapped[list["Illustration"]] = relationship(
        lazy="selectin", order_by="Illustration.position", passive_deletes=True
    )


class Illustration(Base):
    """
    Метаданные иллюстрации; файл хранится по UUID иллюстрации
    """

    __tablename__ = "illustrations"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_illustrations_size_positive"),
        CheckConstraint("position >= 0", name="ck_illustrations_position_not_negative"),
        Index("ix_illustrations_publication_id", "publication_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    publication_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.publications.id", ondelete="CASCADE")
    )
    content_type: Mapped[str] = mapped_column(String(50))
    size: Mapped[int] = mapped_column(Integer)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Review(Base):
    """
    Результат AI-проверки текста публикации
    """

    __tablename__ = "reviews"
    __table_args__ = (
        Index("ix_reviews_publication_id", "publication_id"),
        {"schema": SCHEMA},
    )
    # Результат возвращается сразу после сохранения, поэтому значения по умолчанию
    # читаются из RETURNING той же вставки
    __mapper_args__ = {"eager_defaults": True}

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    publication_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.publications.id", ondelete="CASCADE")
    )
    provider: Mapped[AIProvider] = mapped_column(pg_enum(AIProvider, "ai_provider", SCHEMA))
    kind: Mapped[ReviewKind] = mapped_column(pg_enum(ReviewKind, "review_kind", SCHEMA))
    mode: Mapped[ReviewMode] = mapped_column(pg_enum(ReviewMode, "review_mode", SCHEMA))
    source_text: Mapped[str] = mapped_column(Text)
    result: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
