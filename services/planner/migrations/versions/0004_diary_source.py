"""
Добавить источник дел «дневник»: напоминание заполнить запись на следующий день
"""

from alembic import op

revision = "0004_diary_source"
down_revision = "0003_calendar_days"
branch_labels = None
depends_on = None

SCHEMA = "planner"


def upgrade() -> None:
    """
    Добавить значение diary в перечисление источников дел

    Значение фиксируется сразу: следующая миграция использует его в условии индекса,
    а новое значение перечисления нельзя использовать в той же транзакции.
    """
    with op.get_context().autocommit_block():
        op.execute(f"ALTER TYPE {SCHEMA}.plan_source ADD VALUE IF NOT EXISTS 'diary'")


def downgrade() -> None:
    """
    Значение перечисления PostgreSQL не удаляется: дела из дневника станут ручными
    """
    op.execute(f"UPDATE {SCHEMA}.items SET source = 'manual' WHERE source = 'diary'")
