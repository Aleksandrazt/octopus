"""
Хранение линейных сценариев и команд их шагов
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0002_scenarios"
down_revision = "0001_tasks"


def upgrade() -> None:
    """
    Создаёт журнал запусков и связывает новые команды с именами шагов
    """
    op.create_table(
        "scenarios",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("definition", JSONB, nullable=False),
        sa.Column("progress", JSONB, nullable=False),
        sa.Column("active", sa.Boolean, nullable=False),
        sa.Column(
            "checked_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        schema="workflow",
    )
    op.create_index(
        "scenarios_active",
        "scenarios",
        ["checked_at"],
        schema="workflow",
        postgresql_where=sa.text("active"),
    )
    op.add_column(
        "tasks",
        sa.Column("run_id", sa.Uuid, sa.ForeignKey("workflow.scenarios.id")),
        schema="workflow",
    )
    op.add_column("tasks", sa.Column("step_name", sa.String), schema="workflow")
    op.create_unique_constraint(
        "task_per_run_step", "tasks", ["run_id", "step_name"], schema="workflow"
    )


def downgrade() -> None:
    """
    Убирает связи команд и журнал сценариев
    """
    op.drop_constraint("task_per_run_step", "tasks", schema="workflow")
    op.drop_column("tasks", "step_name", schema="workflow")
    op.drop_column("tasks", "run_id", schema="workflow")
    op.drop_table("scenarios", schema="workflow")
