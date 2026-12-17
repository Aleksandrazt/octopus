"""
Добавить источник дел «планы»: пункт планов проекта, взятый в день из подсказок
"""

from alembic import op

revision = "0006_roadmap_source"
down_revision = "0005_diary_reminder_unique"
branch_labels = None
depends_on = None

SCHEMA = "planner"


def upgrade() -> None:
    """
    Добавить значение roadmap в перечисление источников дел

    ALTER TYPE ... ADD VALUE выполняется вне транзакции миграции, как и для дневника.
    """
    with op.get_context().autocommit_block():
        op.execute(f"ALTER TYPE {SCHEMA}.plan_source ADD VALUE IF NOT EXISTS 'roadmap'")


def downgrade() -> None:
    """
    Значение перечисления PostgreSQL не удаляется: дела из планов станут ручными
    """
    op.execute(f"UPDATE {SCHEMA}.items SET source = 'manual' WHERE source = 'roadmap'")
