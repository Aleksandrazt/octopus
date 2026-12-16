"""
Связать цитату трекера с записью дневника
"""

import sqlalchemy as sa
from alembic import op

revision = "0006_quote_diary_link"
down_revision = "0005_item_quotes"
branch_labels = None
depends_on = None

SCHEMA = "tracker"


def upgrade() -> None:
    """
    Добавить ссылку на запись дневника с цитатой
    """
    op.add_column("quotes", sa.Column("diary_entry_id", sa.Uuid(), nullable=True), schema=SCHEMA)


def downgrade() -> None:
    """
    Убрать ссылку на запись дневника с цитатой
    """
    op.drop_column("quotes", "diary_entry_id", schema=SCHEMA)
