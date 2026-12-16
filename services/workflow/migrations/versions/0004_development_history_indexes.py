"""
Индексы журнала запусков разработки
"""

import sqlalchemy as sa
from alembic import op

revision = "0004_development_history_indexes"
down_revision = "0003_development_runs"

DEVELOPMENT_RUN = sa.text("definition ->> 'category' = 'development'")
INDEXES = {
    "scenarios_development_created": ("created_at DESC", "id DESC"),
    "scenarios_development_project": (
        "((((definition -> 'steps'::text) -> 0) -> 'input'::text) ->> 'project_id'::text)",
        "created_at",
    ),
    "scenarios_development_task": (
        "((((definition -> 'steps'::text) -> 0) -> 'input'::text) ->> 'bitrix_task_id'::text)",
        "created_at",
    ),
}


def upgrade() -> None:
    """
    Добавляет частичные индексы журнала: общий порядок и отбор по проекту и задаче
    """
    for name, columns in INDEXES.items():
        op.create_index(
            name,
            "scenarios",
            [sa.text(column) for column in columns],
            schema="workflow",
            postgresql_where=DEVELOPMENT_RUN,
        )


def downgrade() -> None:
    """
    Убирает индексы журнала запусков разработки
    """
    for name in INDEXES:
        op.drop_index(name, table_name="scenarios", schema="workflow")
