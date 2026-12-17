"""
Добавить файлы позиций (фильмы, серии, книги) и хеш кадров для проверки дублей
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from services.common.db.types import pg_enum
from services.tracker.enums import MediaKind, PlaybackState

revision = "0007_media_files"
down_revision = "0006_quote_diary_link"
branch_labels = None
depends_on = None

SCHEMA = "tracker"
KIND = pg_enum(MediaKind, "media_kind", SCHEMA)
PLAYBACK = pg_enum(PlaybackState, "playback_state", SCHEMA)


def upgrade() -> None:
    """
    Добавить SHA-256 кадрам и создать таблицу файлов позиций

    Хеш уже загруженных кадров пуст: сервис досчитывает его после запуска,
    потому что файлы лежат в томе сервиса, а не в базе.
    """
    op.add_column("images", sa.Column("sha256", sa.String(64), nullable=True), schema=SCHEMA)
    op.create_index("ix_images_sha256", "images", ["sha256"], schema=SCHEMA)
    op.create_table(
        "media_files",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("kind", KIND, nullable=False),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("file_name", sa.String(255), nullable=False),
        sa.Column("title", sa.String(200), nullable=True),
        sa.Column("season", sa.Integer(), nullable=True),
        sa.Column("episode", sa.Integer(), nullable=True),
        sa.Column("duration", sa.Double(), nullable=True),
        sa.Column("probe", JSONB(), nullable=True),
        sa.Column("main_audio", sa.Integer(), nullable=True),
        sa.Column("default_subtitle", sa.Integer(), nullable=True),
        sa.Column("playback", PLAYBACK, server_default="ready", nullable=False),
        sa.Column("playback_file", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("playback_error", sa.Text(), nullable=True),
        sa.Column("revision", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("size > 0", name="ck_media_files_size_positive"),
        sa.CheckConstraint(
            "coalesce(season, 0) >= 0 AND coalesce(episode, 0) >= 0",
            name="ck_media_files_numbers_not_negative",
        ),
        sa.ForeignKeyConstraint(["item_id"], [f"{SCHEMA}.items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        schema=SCHEMA,
    )
    op.create_index("ix_media_files_item_id", "media_files", ["item_id"], schema=SCHEMA)
    op.create_index("ix_media_files_sha256", "media_files", ["sha256"], schema=SCHEMA)
    op.create_index("ix_media_files_playback", "media_files", ["playback"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу файлов позиций, их перечисления и хеш кадров
    """
    op.drop_table("media_files", schema=SCHEMA)
    PLAYBACK.drop(op.get_bind(), checkfirst=True)
    KIND.drop(op.get_bind(), checkfirst=True)
    op.drop_index("ix_images_sha256", table_name="images", schema=SCHEMA)
    op.drop_column("images", "sha256", schema=SCHEMA)
