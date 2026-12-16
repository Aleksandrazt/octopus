"""
Описание таблиц трекера: позиции, их кадры и цитаты
"""

from datetime import date, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from services.common.db.types import pg_enum
from services.tracker.enums import TitleKind, TrackStatus

SCHEMA: Final = "tracker"
TITLE_LENGTH: Final = 200
CREATOR_LENGTH: Final = 200
GENRE_LENGTH: Final = 50
PLATFORM_LENGTH: Final = 100
RECOMMENDED_BY_LENGTH: Final = 100
IMPORT_KEY_LENGTH: Final = 100
QUOTE_LENGTH: Final = 5000
QUOTE_SOURCE_LENGTH: Final = 300
# Позиции без даты окончания при сортировке по ней идут первыми по возрастанию
NO_FINISH_DATE: Final = "0001-01-01"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Tracker
    """


class TrackedItem(Base):
    """
    Фильм, сериал, аниме, мультфильм, игра или книга со статусом, оценкой и заметками
    """

    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_items_title_not_blank"),
        CheckConstraint("rating IS NULL OR rating BETWEEN 1 AND 10", name="ck_items_rating_range"),
        CheckConstraint(
            "finished_at IS NULL OR status IN ('completed', 'dropped')",
            name="ck_items_finished_at_for_finished",
        ),
        CheckConstraint(
            "coalesce(season, 0) >= 0 AND coalesce(progress, 0) >= 0 "
            "AND coalesce(progress_total, 0) >= 0",
            name="ck_items_progress_not_negative",
        ),
        Index("ix_items_kind_status", "kind", "status"),
        Index("ix_items_genres", "genres", postgresql_using="gin"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    kind: Mapped[TitleKind] = mapped_column(pg_enum(TitleKind, "title_kind", SCHEMA))
    title: Mapped[str] = mapped_column(String(TITLE_LENGTH))
    status: Mapped[TrackStatus] = mapped_column(
        pg_enum(TrackStatus, "track_status", SCHEMA), server_default=TrackStatus.PLANNED.value
    )
    # Оценка по десятибалльной шкале; оценки LiveLib из пяти звёзд удваиваются при импорте
    rating: Mapped[int | None] = mapped_column(SmallInteger)
    # Режиссёр, студия, разработчик или автор — по виду позиции
    creator: Mapped[str | None] = mapped_column(String(CREATOR_LENGTH))
    year: Mapped[int | None] = mapped_column(SmallInteger)
    genres: Mapped[list[str]] = mapped_column(
        ARRAY(String(GENRE_LENGTH)), server_default=text("'{}'")
    )
    platform: Mapped[str | None] = mapped_column(String(PLATFORM_LENGTH))
    # Сезон, серия и число серий у сериалов; страница и число страниц у книг
    season: Mapped[int | None] = mapped_column(Integer)
    progress: Mapped[int | None] = mapped_column(Integer)
    progress_total: Mapped[int | None] = mapped_column(Integer)
    comment: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str | None] = mapped_column(Text)
    recommended_by: Mapped[str | None] = mapped_column(String(RECOMMENDED_BY_LENGTH))
    started_at: Mapped[date | None] = mapped_column(Date)
    finished_at: Mapped[date | None] = mapped_column(Date)
    # Ключ внешнего источника, например livelib:1015860580: повторный импорт не плодит дубли
    import_key: Mapped[str | None] = mapped_column(String(IMPORT_KEY_LENGTH), unique=True)
    # Запись дневника о завершении: вторая отметка «завершено» новую запись не создаёт
    diary_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    # Заготовка поста о позиции в Publications: повторный запрос открывает её же
    publication_id: Mapped[UUID | None] = mapped_column(Uuid)
    # Колонки сортировки без NULL: курсор сравнивает только непустые значения
    rating_rank: Mapped[int] = mapped_column(
        SmallInteger, Computed("coalesce(rating, 0)", persisted=True)
    )
    # Приставка «0» у позиций с автором и «1» без него: без автора идут в конце
    creator_rank: Mapped[str] = mapped_column(
        Text,
        Computed("CASE WHEN creator IS NULL THEN '1' ELSE '0' || creator END", persisted=True),
    )
    finished_rank: Mapped[date] = mapped_column(
        Date, Computed(f"coalesce(finished_at, DATE '{NO_FINISH_DATE}')", persisted=True)
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Кадры нужны при каждом чтении позиции, поэтому загружаются вместе с ней
    images: Mapped[list["TrackedImage"]] = relationship(
        lazy="selectin", order_by="TrackedImage.position", passive_deletes=True
    )
    quotes: Mapped[list["TrackedQuote"]] = relationship(
        lazy="selectin", order_by="TrackedQuote.position", passive_deletes=True
    )


class TrackedImage(Base):
    """
    Кадр, скриншот или обложка позиции; файл хранится по UUID изображения
    """

    __tablename__ = "images"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_images_size_positive"),
        CheckConstraint("position >= 0", name="ck_images_position_not_negative"),
        Index("ix_images_item_id", "item_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    item_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE")
    )
    content_type: Mapped[str] = mapped_column(String(50))
    size: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TrackedQuote(Base):
    """
    Цитата из позиции: реплика из фильма, строка из книги или игры
    """

    __tablename__ = "quotes"
    __table_args__ = (
        CheckConstraint("length(trim(text)) > 0", name="ck_quotes_text_not_blank"),
        CheckConstraint("position >= 0", name="ck_quotes_position_not_negative"),
        Index("ix_quotes_item_id", "item_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    item_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE")
    )
    text: Mapped[str] = mapped_column(String(QUOTE_LENGTH))
    # Кто сказал или где найти: персонаж, глава, страница, таймкод
    source: Mapped[str | None] = mapped_column(String(QUOTE_SOURCE_LENGTH))
    # Запись дневника с цитатой: повторная отправка новую запись не создаёт
    diary_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
