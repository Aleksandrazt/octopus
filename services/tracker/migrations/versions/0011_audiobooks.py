"""
Добавить аудиокниги: вид позиции, аудиофайлы, номер фрагмента главы и закладку
"""

import sqlalchemy as sa
from alembic import op

revision = "0011_audiobooks"
down_revision = "0010_item_notes"
branch_labels = None
depends_on = None

SCHEMA = "tracker"
TABLE = "media_files"
PART_CHECK = "ck_media_files_part_not_negative"


def upgrade() -> None:
    """
    Добавить значения перечислений и колонки; в новой базе значения уже есть
    """
    op.execute(f"ALTER TYPE {SCHEMA}.title_kind ADD VALUE IF NOT EXISTS 'audiobook'")
    op.execute(f"ALTER TYPE {SCHEMA}.media_kind ADD VALUE IF NOT EXISTS 'audio'")
    op.add_column(TABLE, sa.Column("part", sa.Integer(), nullable=True), schema=SCHEMA)
    op.add_column(
        TABLE, sa.Column("listened_at", sa.DateTime(timezone=True), nullable=True), schema=SCHEMA
    )
    op.create_check_constraint(PART_CHECK, TABLE, "coalesce(part, 0) >= 0", schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить колонки; значения перечислений PostgreSQL удалить нельзя, поэтому они остаются
    """
    op.drop_constraint(PART_CHECK, TABLE, schema=SCHEMA)
    op.drop_column(TABLE, "listened_at", schema=SCHEMA)
    op.drop_column(TABLE, "part", schema=SCHEMA)
