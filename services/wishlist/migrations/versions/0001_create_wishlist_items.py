"""
Создать таблицу планируемых покупок
"""

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum
from services.wishlist.enums import WishPriority, WishStatus

revision = "0001_create_wishlist_items"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "wishlist"
PRIORITY = pg_enum(WishPriority, "wish_priority", SCHEMA)
STATUS = pg_enum(WishStatus, "wish_status", SCHEMA)


def upgrade() -> None:
    """
    Создать перечисления и таблицу покупок
    """
    op.create_table(
        "items",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("url", sa.Text(), nullable=True),
        sa.Column("price", sa.Numeric(12, 2), nullable=True),
        sa.Column("currency", sa.String(3), nullable=True),
        sa.Column("category", sa.String(100), nullable=True),
        sa.Column("priority", PRIORITY, server_default="medium", nullable=False),
        sa.Column("status", STATUS, server_default="planned", nullable=False),
        sa.Column("target_date", sa.Date(), nullable=True),
        sa.Column("purchased_at", sa.Date(), nullable=True),
        sa.Column(
            "price_rank",
            sa.Numeric(12, 2),
            sa.Computed("coalesce(price, -1)", persisted=True),
            nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_items_title_not_blank"),
        sa.CheckConstraint("price IS NULL OR price >= 0", name="ck_items_price_not_negative"),
        sa.CheckConstraint(
            "price IS NULL OR currency IS NOT NULL", name="ck_items_price_has_currency"
        ),
        sa.CheckConstraint(
            "purchased_at IS NULL OR status = 'purchased'",
            name="ck_items_purchased_at_for_purchased",
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_items_status", "items", ["status"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу и перечисления покупок
    """
    op.drop_table("items", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.wish_status")
    op.execute(f"DROP TYPE {SCHEMA}.wish_priority")
