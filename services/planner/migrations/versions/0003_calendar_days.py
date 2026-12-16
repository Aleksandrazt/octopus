"""
Создать таблицу сохранённых событий календаря по дням
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0003_calendar_days"
down_revision = "0002_templates"
branch_labels = None
depends_on = None

SCHEMA = "planner"


def upgrade() -> None:
    """
    Создать таблицу событий дня
    """
    op.create_table(
        "calendar_days",
        sa.Column("account", sa.String(320), primary_key=True),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("zone", sa.String(64), primary_key=True),
        sa.Column("events", postgresql.JSONB(), nullable=False),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=False),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить таблицу событий дня
    """
    op.drop_table("calendar_days", schema=SCHEMA)
