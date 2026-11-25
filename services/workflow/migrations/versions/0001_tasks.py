"""
Регистрация запусков Workflow
"""

from alembic import op

revision = "0001_tasks"
down_revision = None


def upgrade():
    """
    Создаёт таблицу запусков или принимает существующую таблицу
    """
    op.execute("""CREATE TABLE IF NOT EXISTS workflow.tasks (
    id uuid PRIMARY KEY,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published boolean NOT NULL DEFAULT false
)""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS tasks_pending ON workflow.tasks (created_at) "
        "WHERE NOT published"
    )


def downgrade():
    """
    Удаляет таблицу запусков Workflow
    """
    op.drop_table("tasks", schema="workflow")
