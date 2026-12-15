"""
Добавить цитаты позиций трекера
"""

import sqlalchemy as sa
from alembic import op

revision = "0005_item_quotes"
down_revision = "0004_publication_link"
branch_labels = None
depends_on = None

SCHEMA = "tracker"


def upgrade() -> None:
    """
    Создать таблицу цитат с привязкой к позиции
    """
    op.create_table(
        "quotes",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.String(length=5000), nullable=False),
        sa.Column("source", sa.String(length=300), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(text)) > 0", name="ck_quotes_text_not_blank"),
        sa.CheckConstraint("position >= 0", name="ck_quotes_position_not_negative"),
        sa.ForeignKeyConstraint(["item_id"], [f"{SCHEMA}.items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        schema=SCHEMA,
    )
    op.create_index("ix_quotes_item_id", "quotes", ["item_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу цитат
    """
    op.drop_index("ix_quotes_item_id", table_name="quotes", schema=SCHEMA)
    op.drop_table("quotes", schema=SCHEMA)
