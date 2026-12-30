"""
Описание таблиц публикаций, иллюстраций, цитат, версий текста и AI-проверок
"""

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, MappedColumn, mapped_column, relationship

from services.common.db.types import pg_enum
from services.common.schemas.tags import TAG_LENGTH
from services.publications.enums import (
    LegacyAIProvider,
    PublicationKind,
    PublicationStatus,
    ReviewKind,
    VersionSource,
)

SCHEMA: Final = "publications"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Publications
    """


def created_at_column() -> MappedColumn[datetime]:
    """
    Колонка времени создания записи
    """
    return mapped_column(DateTime(timezone=True), server_default=func.now())


def publication_fk() -> MappedColumn[UUID]:
    """
    Ссылка на публикацию с каскадным удалением
    """
    return mapped_column(Uuid, ForeignKey(f"{SCHEMA}.publications.id", ondelete="CASCADE"))


class Publication(Base):
    """
    Публикация: текст поста, стадия и ссылки на пост и запись дневника
    """

    __tablename__ = "publications"
    __table_args__ = (
        Index("ix_publications_status", "status"),
        Index("ix_publications_kind", "kind"),
        Index("ix_publications_tags", "tags", postgresql_using="gin"),
        UniqueConstraint("source_key", name="uq_publications_source_key"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str | None] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(Text, server_default="")
    # Пункты плана [{"text": ..., "done": ...}] по порядку; текст поста они не меняют
    plan: Mapped[list[dict[str, object]]] = mapped_column(JSONB, server_default=sql_text("'[]'"))
    status: Mapped[PublicationStatus] = mapped_column(
        pg_enum(PublicationStatus, "publication_status", SCHEMA),
        server_default=PublicationStatus.DRAFT.value,
    )
    kind: Mapped[PublicationKind] = mapped_column(
        pg_enum(PublicationKind, "publication_kind", SCHEMA),
        server_default=PublicationKind.POST.value,
    )
    post_url: Mapped[str | None] = mapped_column(String(2048))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    diary_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    # Источник заготовки: «tracker:<id позиции>» или «notes:<id записи>»
    source_key: Mapped[str | None] = mapped_column(String(100))
    # Тип источника со слов его сервиса, например вид позиции трекера: movie, book
    source_type: Mapped[str | None] = mapped_column(String(50))
    tags: Mapped[list[str]] = mapped_column(
        ARRAY(String(TAG_LENGTH)), server_default=sql_text("'{}'")
    )
    created_at: Mapped[datetime] = created_at_column()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Иллюстрации и цитаты нужны при каждом чтении публикации, поэтому загружаются вместе с ней
    illustrations: Mapped[list["Illustration"]] = relationship(
        lazy="selectin", order_by="Illustration.position", passive_deletes=True
    )
    quotes: Mapped[list["Quote"]] = relationship(
        lazy="selectin", order_by="Quote.position", passive_deletes=True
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
        UniqueConstraint(
            "publication_id", "source_key", name="uq_illustrations_publication_source_key"
        ),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    publication_id: Mapped[UUID] = publication_fk()
    content_type: Mapped[str] = mapped_column(String(50))
    size: Mapped[int] = mapped_column(Integer)
    position: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str | None] = mapped_column(String(2000))
    source_key: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = created_at_column()


class Quote(Base):
    """
    Цитата, собранная для публикации
    """

    __tablename__ = "quotes"
    __table_args__ = (
        CheckConstraint("position >= 0", name="ck_quotes_position_not_negative"),
        Index("ix_quotes_publication_id", "publication_id"),
        UniqueConstraint("publication_id", "source_key", name="uq_quotes_publication_source_key"),
        {"schema": SCHEMA},
    )
    __mapper_args__ = {"eager_defaults": True}

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    publication_id: Mapped[UUID] = publication_fk()
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str | None] = mapped_column(String(300))
    position: Mapped[int] = mapped_column(Integer)
    # Источник перенесённой цитаты: повторный перенос не создаёт её копию
    source_key: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = created_at_column()


class TextVersion(Base):
    """
    Сохранённая версия текста публикации
    """

    __tablename__ = "text_versions"
    __table_args__ = (
        Index("ix_text_versions_publication_id", "publication_id"),
        {"schema": SCHEMA},
    )
    __mapper_args__ = {"eager_defaults": True}

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    publication_id: Mapped[UUID] = publication_fk()
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[VersionSource] = mapped_column(pg_enum(VersionSource, "version_source", SCHEMA))
    # Провайдер прежней AI-вычитки: колонка оставлена ради сохранённых версий
    provider: Mapped[LegacyAIProvider | None] = mapped_column(
        pg_enum(LegacyAIProvider, "ai_provider", SCHEMA)
    )
    # Время записи, а не транзакции: снимок автора и вычитка из одной транзакции
    # должны идти в истории по порядку
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )


class Review(Base):
    """
    Результат AI-проверки текста публикации

    AI-проверка убрана: таблица и модель оставлены, чтобы не терять сохранённые
    результаты и не расходиться со схемой миграций. Сервис их больше не читает.
    """

    __tablename__ = "reviews"
    __table_args__ = (
        Index("ix_reviews_publication_id", "publication_id"),
        {"schema": SCHEMA},
    )
    __mapper_args__ = {"eager_defaults": True}

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    publication_id: Mapped[UUID] = publication_fk()
    provider: Mapped[LegacyAIProvider] = mapped_column(
        pg_enum(LegacyAIProvider, "ai_provider", SCHEMA)
    )
    kind: Mapped[ReviewKind] = mapped_column(pg_enum(ReviewKind, "review_kind", SCHEMA))
    source_text: Mapped[str] = mapped_column(Text)
    result: Mapped[str] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_at_column()
