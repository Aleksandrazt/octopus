"""
Создать журнал выдачи открытых значений
"""

import sqlalchemy as sa
from alembic import op

revision = "0006_access_events"
down_revision = "0005_env_sets"
branch_labels = None
depends_on = None

SCHEMA = "credentials"


def upgrade() -> None:
    """
    Создать таблицу событий выдачи и отказов с индексом по времени
    """
    op.create_table(
        "access_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column(
            "occurred_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("outcome", sa.String(32), nullable=False),
        sa.Column("caller", sa.String(50), nullable=False),
        sa.Column("record_id", sa.Uuid(), nullable=True),
        sa.Column("record_key", sa.String(200), nullable=True),
        sa.Column("items", sa.Integer(), nullable=True),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_credentials_access_events_occurred_at",
        "access_events",
        ["occurred_at"],
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить журнал выдачи
    """
    op.drop_index(
        "ix_credentials_access_events_occurred_at", table_name="access_events", schema=SCHEMA
    )
    op.drop_table("access_events", schema=SCHEMA)
