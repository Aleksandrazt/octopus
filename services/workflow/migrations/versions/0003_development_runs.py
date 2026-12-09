"""
История разработки и очередь уведомлений Workflow
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_development_runs"
down_revision = "0002_scenarios"


def upgrade() -> None:
    """
    Добавляет время регистрации запусков и очередь уведомлений
    """
    op.add_column(
        "scenarios",
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        schema="workflow",
    )
    op.create_table(
        "development_notifications",
        sa.Column("run_id", sa.Uuid, sa.ForeignKey("workflow.scenarios.id"), primary_key=True),
        sa.Column("status", sa.String, primary_key=True),
        sa.Column("attempts", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column(
            "next_attempt", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        schema="workflow",
    )


def downgrade() -> None:
    """
    Убирает очередь уведомлений и время регистрации запусков
    """
    op.drop_table("development_notifications", schema="workflow")
    op.drop_column("scenarios", "created_at", schema="workflow")
