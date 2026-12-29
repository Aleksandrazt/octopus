"""
Описание таблиц трекера: позиции, их кадры, файлы, цитаты, заметки и прошлые прохождения
"""

from datetime import date, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    BigInteger,
    CheckConstraint,
    ColumnElement,
    Computed,
    Date,
    DateTime,
    Double,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Uuid,
    case,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from services.common.db.types import pg_enum
from services.tracker.enums import MediaKind, PlaybackState, TitleKind, TrackStatus

SCHEMA: Final = "tracker"
TITLE_LENGTH: Final = 200
CREATOR_LENGTH: Final = 200
GENRE_LENGTH: Final = 50
PLATFORM_LENGTH: Final = 100
RECOMMENDED_BY_LENGTH: Final = 100
IMPORT_KEY_LENGTH: Final = 100
QUOTE_LENGTH: Final = 5000
QUOTE_SOURCE_LENGTH: Final = 300
NOTE_LENGTH: Final = 10000
FILE_NAME_LENGTH: Final = 255
MEDIA_TITLE_LENGTH: Final = 200
CONTENT_TYPE_LENGTH: Final = 50
SHA256_LENGTH: Final = 64
# Позиции без даты окончания при сортировке по ней идут первыми по возрастанию
NO_FINISH_DATE: Final = "0001-01-01"
# До скольких знаков дополняются числа в имени файла, чтобы «2» шло раньше «10»
SORTED_DIGITS: Final = 8


def natural_order(name: ColumnElement[str]) -> ColumnElement[str]:
    """
    Ключ сортировки имени файла, в котором «2» идёт раньше «10»

    Каждое число дополняется нулями слева до SORTED_DIGITS знаков.
    """
    zeros = "0" * SORTED_DIGITS
    padded = func.regexp_replace(func.lower(name), r"(\d+)", rf"{zeros}\1", "g")
    return func.regexp_replace(padded, rf"\d*(\d{{{SORTED_DIGITS}}})", r"\1", "g")


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Tracker
    """


class TrackedItem(Base):
    """
    Фильм, сериал, аниме, мультфильм, игра, книга или аудиокнига со статусом, оценкой и заметками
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
    # Сезон, серия и число серий у сериалов; том, глава и число глав у аудиокниг;
    # страница и число страниц у книг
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
    # Заметки идут в порядке записи, как мысли по ходу чтения или просмотра
    notes: Mapped[list["TrackedNote"]] = relationship(
        lazy="selectin",
        order_by=lambda: [TrackedNote.created_at, TrackedNote.id_],
        passive_deletes=True,
    )
    # Прошлые прохождения от раннего к позднему: впечатления сравниваются по порядку
    passes: Mapped[list["TrackedPass"]] = relationship(
        lazy="selectin",
        order_by=lambda: [TrackedPass.created_at, TrackedPass.id_],
        passive_deletes=True,
    )
    # Без номера — первыми (фильм, трейлер), затем по сезону, серии и фрагменту главы,
    # затем аудио — по имени файла, остальное — по загрузке
    media: Mapped[list["TrackedMedia"]] = relationship(
        lazy="selectin",
        order_by=lambda: [
            TrackedMedia.season.asc().nulls_first(),
            TrackedMedia.episode.asc().nulls_first(),
            TrackedMedia.part.asc().nulls_first(),
            case((TrackedMedia.kind == MediaKind.AUDIO, natural_order(TrackedMedia.file_name))),
            TrackedMedia.created_at,
            TrackedMedia.id_,
        ],
        passive_deletes=True,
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
        Index("ix_images_sha256", "sha256"),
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
    # SHA-256 файла: тот же кадр у позиции второй раз не сохраняется; пусто, пока не досчитан
    sha256: Mapped[str | None] = mapped_column(String(SHA256_LENGTH))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TrackedMedia(Base):
    """
    Файл позиции: фильм, серия, глава аудиокниги или книга; содержимое хранится по UUID файла

    У видео сохраняются звуковые дорожки и субтитры, найденные ffprobe, выбранная
    основная дорожка и субтитры по умолчанию. Сезон и серия подставляются из имени
    файла и правятся вручную.
    """

    __tablename__ = "media_files"
    __table_args__ = (
        CheckConstraint("size > 0", name="ck_media_files_size_positive"),
        CheckConstraint(
            "coalesce(season, 0) >= 0 AND coalesce(episode, 0) >= 0",
            name="ck_media_files_numbers_not_negative",
        ),
        CheckConstraint("coalesce(part, 0) >= 0", name="ck_media_files_part_not_negative"),
        Index("ix_media_files_item_id", "item_id"),
        Index("ix_media_files_sha256", "sha256"),
        Index("ix_media_files_playback", "playback"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    item_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE")
    )
    kind: Mapped[MediaKind] = mapped_column(pg_enum(MediaKind, "media_kind", SCHEMA))
    content_type: Mapped[str] = mapped_column(String(CONTENT_TYPE_LENGTH))
    size: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(SHA256_LENGTH))
    file_name: Mapped[str] = mapped_column(String(FILE_NAME_LENGTH))
    title: Mapped[str | None] = mapped_column(String(MEDIA_TITLE_LENGTH))
    season: Mapped[int | None] = mapped_column(Integer)
    episode: Mapped[int | None] = mapped_column(Integer)
    # Фрагмент главы аудиокниги, если она разбита на несколько файлов
    part: Mapped[int | None] = mapped_column(Integer)
    # Когда файл отметили последним прослушанным; закладка — самая поздняя отметка позиции
    listened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration: Mapped[float | None] = mapped_column(Double)
    # Описание дорожек от ffprobe: AudioTrack и SubtitleTrack из schema/media.py
    probe: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    main_audio: Mapped[int | None] = mapped_column(Integer)
    default_subtitle: Mapped[int | None] = mapped_column(Integer)
    playback: Mapped[PlaybackState] = mapped_column(
        pg_enum(PlaybackState, "playback_state", SCHEMA),
        server_default=PlaybackState.READY.value,
    )
    # Перепакованный MP4 для браузера; без него видео играет из исходного файла
    playback_file: Mapped[bool] = mapped_column(server_default=text("false"))
    playback_error: Mapped[str | None] = mapped_column(Text)
    # Растёт при каждой смене дорожки: подготовка по старому выбору не отметит видео готовым
    revision: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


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


class TrackedNote(Base):
    """
    Заметка к позиции: мысль или наблюдение по ходу чтения, просмотра или игры
    """

    __tablename__ = "notes"
    __table_args__ = (
        CheckConstraint("length(trim(text)) > 0", name="ck_notes_text_not_blank"),
        Index("ix_notes_item_id", "item_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    item_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE")
    )
    text: Mapped[str] = mapped_column(String(NOTE_LENGTH))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TrackedPass(Base):
    """
    Прошлое прохождение позиции: все поля того раза, которые меняются от раза к разу

    Создаётся, когда завершённое или брошенное начинают заново: перечитывают,
    пересматривают или переигрывают. Хранит итог, даты, оценку, прогресс, платформу,
    ссылку, мысли и ссылки на запись дневника и заготовку поста того раза.
    """

    __tablename__ = "passes"
    __table_args__ = (
        CheckConstraint("rating IS NULL OR rating BETWEEN 1 AND 10", name="ck_passes_rating_range"),
        CheckConstraint("status IN ('completed', 'dropped')", name="ck_passes_finished"),
        Index("ix_passes_item_id", "item_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    item_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE")
    )
    status: Mapped[TrackStatus] = mapped_column(pg_enum(TrackStatus, "track_status", SCHEMA))
    rating: Mapped[int | None] = mapped_column(SmallInteger)
    comment: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[date | None] = mapped_column(Date)
    finished_at: Mapped[date | None] = mapped_column(Date)
    season: Mapped[int | None] = mapped_column(Integer)
    progress: Mapped[int | None] = mapped_column(Integer)
    progress_total: Mapped[int | None] = mapped_column(Integer)
    platform: Mapped[str | None] = mapped_column(String(PLATFORM_LENGTH))
    url: Mapped[str | None] = mapped_column(Text)
    recommended_by: Mapped[str | None] = mapped_column(String(RECOMMENDED_BY_LENGTH))
    diary_entry_id: Mapped[UUID | None] = mapped_column(Uuid)
    publication_id: Mapped[UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
