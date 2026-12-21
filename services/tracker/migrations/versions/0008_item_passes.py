"""
Добавить историю прошлых прохождений позиций трекера
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0008_item_passes"
down_revision = "0007_media_files"
branch_labels = None
depends_on = None

SCHEMA = "tracker"


def upgrade() -> None:
    """
    Создать таблицу прошлых прохождений с привязкой к позиции
    """
    status = postgresql.ENUM(name="track_status", schema=SCHEMA, create_type=False)
    op.create_table(
        "passes",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("status", status, nullable=False),
        sa.Column("rating", sa.SmallInteger(), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("started_at", sa.Date(), nullable=True),
        sa.Column("finished_at", sa.Date(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "rating IS NULL OR rating BETWEEN 1 AND 10", name="ck_passes_rating_range"
        ),
        sa.CheckConstraint("status IN ('completed', 'dropped')", name="ck_passes_finished"),
        sa.ForeignKeyConstraint(["item_id"], [f"{SCHEMA}.items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        schema=SCHEMA,
    )
    op.create_index("ix_passes_item_id", "passes", ["item_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу прошлых прохождений
    """
    op.drop_index("ix_passes_item_id", table_name="passes", schema=SCHEMA)
    op.drop_table("passes", schema=SCHEMA)
