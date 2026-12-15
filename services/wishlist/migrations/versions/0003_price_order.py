"""
Сортировать покупки по цене внутри своей валюты
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_price_order"
down_revision = "0002_category_rank"
branch_labels = None
depends_on = None

SCHEMA = "wishlist"
PRICE_ORDER = "coalesce(currency || ':' || lpad((price * 100)::bigint::text, 13, '0'), '')"


def upgrade() -> None:
    """
    Заменить числовой ключ цены ключом «валюта и цена»: цены разных валют не сравнимы
    """
    op.add_column(
        "items",
        sa.Column(
            "price_order",
            sa.String(17, collation="C"),
            sa.Computed(PRICE_ORDER, persisted=True),
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.drop_column("items", "price_rank", schema=SCHEMA)


def downgrade() -> None:
    """
    Вернуть числовой ключ цены без учёта валюты
    """
    op.add_column(
        "items",
        sa.Column(
            "price_rank",
            sa.Numeric(12, 2),
            sa.Computed("coalesce(price, -1)", persisted=True),
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.drop_column("items", "price_order", schema=SCHEMA)
