"""
Добавить источник дел «рецепт»: блюдо из раздела «Здоровье и уход», взятое в день
"""

from alembic import op

revision = "0008_recipe_source"
down_revision = "0007_notes_source"
branch_labels = None
depends_on = None

SCHEMA = "planner"


def upgrade() -> None:
    """
    Добавить значение recipe в перечисление источников дел

    ALTER TYPE ... ADD VALUE выполняется вне транзакции миграции, как и для заметок.
    """
    with op.get_context().autocommit_block():
        op.execute(f"ALTER TYPE {SCHEMA}.plan_source ADD VALUE IF NOT EXISTS 'recipe'")


def downgrade() -> None:
    """
    Значение перечисления PostgreSQL не удаляется: дела из рецептов станут ручными
    """
    op.execute(f"UPDATE {SCHEMA}.items SET source = 'manual' WHERE source = 'recipe'")
