"""
Добавить публикациям теги для отбора в списке
"""

import sqlalchemy as sa
from alembic import op

revision = "0005_publication_tags"
down_revision = "0004_publication_kind"
branch_labels = None
depends_on = None

SCHEMA = "publications"
TABLE = "publications"
INDEX = "ix_publications_tags"


def upgrade() -> None:
    """
    Добавить теги; у существующих публикаций тегов нет
    """
    op.add_column(
        TABLE,
        sa.Column("tags", sa.ARRAY(sa.String(50)), server_default=sa.text("'{}'"), nullable=False),
        schema=SCHEMA,
    )
    op.create_index(INDEX, TABLE, ["tags"], schema=SCHEMA, postgresql_using="gin")


def downgrade() -> None:
    """
    Убрать теги публикаций
    """
    op.drop_index(INDEX, table_name=TABLE, schema=SCHEMA)
    op.drop_column(TABLE, "tags", schema=SCHEMA)
