"""
Создать таблицы записей и фотографий дневника
"""

import sqlalchemy as sa
from alembic import op

revision = "0001_create_diary"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "diary"


def upgrade() -> None:
    """
    Создать записи и фотографии с каскадным удалением метаданных
    """
    op.create_table(
        "entries",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("title", sa.String(200), nullable=True),
        sa.Column("text", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_entries_entry_date", "entries", ["entry_date"], schema=SCHEMA)
    op.create_table(
        "photos",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "entry_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.entries.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("caption", sa.Text(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("size > 0", name="ck_photos_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_photos_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index("ix_photos_entry_id", "photos", ["entry_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицы дневника; файлы фотографий остаются в хранилище
    """
    op.drop_table("photos", schema=SCHEMA)
    op.drop_table("entries", schema=SCHEMA)
