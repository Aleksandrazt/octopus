"""
Добавить фотографиям дневника отметку обложки дня
"""

import sqlalchemy as sa
from alembic import op

revision = "0009_photo_day_cover"
down_revision = "0008_activity_templates"
branch_labels = None
depends_on = None

SCHEMA = "diary"


def upgrade() -> None:
    """
    Добавить отметку обложки дня; у имеющихся фото её нет, и обложкой остаётся первое фото
    """
    op.add_column(
        "photos",
        sa.Column("day_cover", sa.Boolean(), server_default=sa.false(), nullable=False),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить отметку обложки дня
    """
    op.drop_column("photos", "day_cover", schema=SCHEMA)
