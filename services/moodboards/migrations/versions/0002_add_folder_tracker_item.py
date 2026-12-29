"""
Добавить папкам связь с позицией трекера
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_add_folder_tracker_item"
down_revision = "0001_create_moodboards"
branch_labels = None
depends_on = None

SCHEMA = "moodboards"


def upgrade() -> None:
    """
    Добавить папкам UUID позиции трекера
    """
    op.add_column("folders", sa.Column("tracker_item_id", sa.Uuid(), nullable=True), schema=SCHEMA)


def downgrade() -> None:
    """
    Убрать связь папок с трекером
    """
    op.drop_column("folders", "tracker_item_id", schema=SCHEMA)
