"""
Добавить план поста: пункты, о которых сказать, отдельно от текста
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0003_publication_plan"
down_revision = "0002_drafts_without_telegram"
branch_labels = None
depends_on = None

SCHEMA = "publications"
TABLE = "publications"


def upgrade() -> None:
    """
    Добавить колонку плана; у существующих публикаций план пустой
    """
    op.add_column(
        TABLE,
        sa.Column("plan", JSONB(), server_default=sa.text("'[]'"), nullable=False),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить колонку плана вместе с пунктами
    """
    op.drop_column(TABLE, "plan", schema=SCHEMA)
