"""
Добавить источник дел «заметки»: запись или шаг цели, взятые в день из подсказок
"""

from alembic import op

revision = "0007_notes_source"
down_revision = "0006_roadmap_source"
branch_labels = None
depends_on = None

SCHEMA = "planner"


def upgrade() -> None:
    """
    Добавить значение notes в перечисление источников дел

    ALTER TYPE ... ADD VALUE выполняется вне транзакции миграции, как и для планов.
    """
    with op.get_context().autocommit_block():
        op.execute(f"ALTER TYPE {SCHEMA}.plan_source ADD VALUE IF NOT EXISTS 'notes'")


def downgrade() -> None:
    """
    Значение перечисления PostgreSQL не удаляется: дела из заметок станут ручными
    """
    op.execute(f"UPDATE {SCHEMA}.items SET source = 'manual' WHERE source = 'notes'")
