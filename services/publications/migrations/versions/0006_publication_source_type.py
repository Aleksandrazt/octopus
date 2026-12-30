"""
Добавить публикациям тип источника для отбора в списке
"""

import sqlalchemy as sa
from alembic import op

revision = "0006_publication_source_type"
down_revision = "0005_publication_tags"
branch_labels = None
depends_on = None

SCHEMA = "publications"
TABLE = "publications"


def upgrade() -> None:
    """
    Добавить тип источника; у существующих публикаций его заполнит сверка с трекером
    """
    op.add_column(TABLE, sa.Column("source_type", sa.String(50), nullable=True), schema=SCHEMA)


def downgrade() -> None:
    """
    Убрать тип источника
    """
    op.drop_column(TABLE, "source_type", schema=SCHEMA)
