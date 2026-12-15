"""
Создать таблицы позиций трекера и их изображений
"""

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum
from services.tracker.enums import TitleKind, TrackStatus

revision = "0001_create_tracker"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "tracker"
KIND = pg_enum(TitleKind, "title_kind", SCHEMA)
STATUS = pg_enum(TrackStatus, "track_status", SCHEMA)


def timestamps() -> list[sa.Column]:
    """
    Колонки времени создания и изменения
    """
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    """
    Создать перечисления, позиции, изображения и очередь дневника
    """
    op.create_table(
        "items",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("kind", KIND, nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("status", STATUS, server_default="planned", nullable=False),
        sa.Column("rating", sa.SmallInteger(), nullable=True),
        sa.Column("creator", sa.String(200), nullable=True),
        sa.Column("year", sa.SmallInteger(), nullable=True),
        sa.Column(
            "genres", sa.ARRAY(sa.String(50)), server_default=sa.text("'{}'"), nullable=False
        ),
        sa.Column("platform", sa.String(100), nullable=True),
        sa.Column("season", sa.Integer(), nullable=True),
        sa.Column("progress", sa.Integer(), nullable=True),
        sa.Column("progress_total", sa.Integer(), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("url", sa.Text(), nullable=True),
        sa.Column("recommended_by", sa.String(100), nullable=True),
        sa.Column("started_at", sa.Date(), nullable=True),
        sa.Column("finished_at", sa.Date(), nullable=True),
        sa.Column("import_key", sa.String(100), nullable=True),
        sa.Column("diary_entry_id", sa.Uuid(), nullable=True),
        sa.Column(
            "rating_rank",
            sa.SmallInteger(),
            sa.Computed("coalesce(rating, 0)", persisted=True),
            nullable=False,
        ),
        sa.Column(
            "creator_rank",
            sa.String(200),
            sa.Computed("coalesce(creator, '')", persisted=True),
            nullable=False,
        ),
        sa.Column(
            "finished_rank",
            sa.Date(),
            sa.Computed("coalesce(finished_at, DATE '0001-01-01')", persisted=True),
            nullable=False,
        ),
        *timestamps(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_items_title_not_blank"),
        sa.CheckConstraint(
            "rating IS NULL OR rating BETWEEN 1 AND 10", name="ck_items_rating_range"
        ),
        sa.CheckConstraint(
            "finished_at IS NULL OR status IN ('completed', 'dropped')",
            name="ck_items_finished_at_for_finished",
        ),
        sa.CheckConstraint(
            "coalesce(season, 0) >= 0 AND coalesce(progress, 0) >= 0 "
            "AND coalesce(progress_total, 0) >= 0",
            name="ck_items_progress_not_negative",
        ),
        sa.UniqueConstraint("import_key", name="items_import_key_key"),
        schema=SCHEMA,
    )
    op.create_index("ix_items_kind_status", "items", ["kind", "status"], schema=SCHEMA)
    op.create_index("ix_items_genres", "items", ["genres"], schema=SCHEMA, postgresql_using="gin")
    op.create_table(
        "images",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "item_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("caption", sa.Text(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("size > 0", name="ck_images_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_images_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index("ix_images_item_id", "images", ["item_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицы и перечисления трекера
    """
    op.drop_table("images", schema=SCHEMA)
    op.drop_table("items", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.track_status")
    op.execute(f"DROP TYPE {SCHEMA}.title_kind")
