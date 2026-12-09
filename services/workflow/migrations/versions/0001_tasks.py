"""
Регистрация запусков Workflow
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0001_tasks"
down_revision = None


def upgrade() -> None:
    """
    Создаёт таблицу запусков или принимает существующую таблицу
    """
    op.create_table(
        "tasks",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("payload", JSONB, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("published", sa.Boolean, nullable=False, server_default=sa.false()),
        schema="workflow",
        if_not_exists=True,
    )
    op.create_index(
        "tasks_pending",
        "tasks",
        ["created_at"],
        schema="workflow",
        postgresql_where=sa.text("NOT published"),
        if_not_exists=True,
    )


def downgrade() -> None:
    """
    Удаляет таблицу запусков Workflow
    """
    op.drop_table("tasks", schema="workflow")
