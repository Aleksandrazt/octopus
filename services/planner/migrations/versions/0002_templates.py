"""
Создать таблицу своих заготовок дел
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_templates"
down_revision = "0001_create_planner"
branch_labels = None
depends_on = None

SCHEMA = "planner"


def upgrade() -> None:
    """
    Создать таблицу заготовок
    """
    op.create_table(
        "templates",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_templates_title_not_blank"),
        sa.CheckConstraint(
            "end_time IS NULL OR (start_time IS NOT NULL AND end_time > start_time)",
            name="ck_templates_time_order",
        ),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить таблицу заготовок
    """
    op.drop_table("templates", schema=SCHEMA)
