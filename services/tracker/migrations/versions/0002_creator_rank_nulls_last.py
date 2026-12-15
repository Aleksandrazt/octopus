"""
Ставить позиции без автора в конец сортировки по автору
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_creator_rank_nulls_last"
down_revision = "0001_create_tracker"
branch_labels = None
depends_on = None

SCHEMA = "tracker"
# Приставка «0» у позиций с автором и «1» без него: по возрастанию пустые идут последними
NULLS_LAST = "CASE WHEN creator IS NULL THEN '1' ELSE '0' || creator END"
NULLS_FIRST = "coalesce(creator, '')"


def replace_rank(expression: str, column_type: sa.types.TypeEngine) -> None:
    """
    Пересоздать вычисляемую колонку сортировки по автору с новым выражением
    """
    op.drop_column("items", "creator_rank", schema=SCHEMA)
    op.add_column(
        "items",
        sa.Column(
            "creator_rank",
            column_type,
            sa.Computed(expression, persisted=True),
            nullable=False,
        ),
        schema=SCHEMA,
    )


def upgrade() -> None:
    """
    Пересчитать колонку сортировки: позиции без автора — в конце
    """
    replace_rank(NULLS_LAST, sa.Text())


def downgrade() -> None:
    """
    Вернуть прежнюю сортировку, где позиции без автора шли первыми
    """
    replace_rank(NULLS_FIRST, sa.String(200))
