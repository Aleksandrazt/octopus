"""
Добавить заметки к позициям трекера
"""

import sqlalchemy as sa
from alembic import op

revision = "0010_item_notes"
down_revision = "0009_pass_snapshot"
branch_labels = None
depends_on = None

SCHEMA = "tracker"


def upgrade() -> None:
    """
    Создать таблицу заметок с привязкой к позиции
    """
    op.create_table(
        "notes",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.String(length=10000), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(text)) > 0", name="ck_notes_text_not_blank"),
        sa.ForeignKeyConstraint(["item_id"], [f"{SCHEMA}.items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        schema=SCHEMA,
    )
    op.create_index("ix_notes_item_id", "notes", ["item_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу заметок
    """
    op.drop_index("ix_notes_item_id", table_name="notes", schema=SCHEMA)
    op.drop_table("notes", schema=SCHEMA)
