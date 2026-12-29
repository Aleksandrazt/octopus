"""
Создать таблицу своей раскладки задач Битрикс24 по дням
"""

import sqlalchemy as sa
from alembic import op

revision = "0004_task_days"
down_revision = "0003_task_marks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """
    Создать таблицу раскладки: один день на задачу
    """
    op.create_table(
        "task_days",
        sa.Column("task_id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("task_id > 0", name="ck_task_days_task_id_positive"),
        schema="development",
    )


def downgrade() -> None:
    """
    Удалить таблицу раскладки
    """
    op.drop_table("task_days", schema="development")
