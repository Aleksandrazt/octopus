"""
Добавить колонку сортировки покупок по категории
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_category_rank"
down_revision = "0001_create_wishlist_items"
branch_labels = None
depends_on = None

SCHEMA = "wishlist"


def upgrade() -> None:
    """
    Добавить вычисляемую категорию без NULL: курсор сортировки сравнивает непустые значения
    """
    op.add_column(
        "items",
        sa.Column(
            "category_rank",
            sa.String(100),
            sa.Computed("coalesce(category, '')", persisted=True),
            nullable=False,
        ),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить колонку сортировки по категории
    """
    op.drop_column("items", "category_rank", schema=SCHEMA)
