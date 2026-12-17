"""
Создать таблицу своих отметок очерёдности задач Битрикс24
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_task_marks"
down_revision = "0002_project_bitrix_groups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """
    Создать таблицу отметок: одна отметка на задачу
    """
    op.create_table(
        "task_marks",
        sa.Column("task_id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("queue", sa.String(16), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("task_id > 0", name="ck_task_marks_task_id_positive"),
        sa.CheckConstraint("queue IN ('now', 'next', 'paused')", name="ck_task_marks_queue"),
        schema="development",
    )


def downgrade() -> None:
    """
    Удалить таблицу отметок
    """
    op.drop_table("task_marks", schema="development")
