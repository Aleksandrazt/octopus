"""
Создать таблицу ачивок разделов
"""

import sqlalchemy as sa
from alembic import op

revision = "0001_create_achievements"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "achievements"


def upgrade() -> None:
    """
    Создать таблицу ачивок
    """
    op.create_table(
        "achievements",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("source", sa.String(50), nullable=False),
        sa.Column("code", sa.String(100), nullable=False),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("description", sa.String(300), nullable=False),
        sa.Column("icon", sa.String(16), nullable=False),
        sa.Column("goal", sa.Integer(), nullable=False),
        sa.Column("progress", sa.Integer(), nullable=False),
        sa.Column("unlocked_on", sa.Date(), nullable=True),
        sa.Column("diary_entry_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("source", "code", name="uq_achievements_source_code"),
        sa.CheckConstraint("goal > 0", name="ck_achievements_goal_positive"),
        sa.CheckConstraint("progress >= 0", name="ck_achievements_progress_not_negative"),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить таблицу ачивок
    """
    op.drop_table("achievements", schema=SCHEMA)
