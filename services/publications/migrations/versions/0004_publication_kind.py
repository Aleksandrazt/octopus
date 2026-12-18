"""
Разделить публикации на посты для канала и художественные тексты
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004_publication_kind"
down_revision = "0003_publication_plan"
branch_labels = None
depends_on = None

SCHEMA = "publications"
TABLE = "publications"
KIND = postgresql.ENUM("post", "fiction", name="publication_kind", schema=SCHEMA)


def upgrade() -> None:
    """
    Добавить вид публикации; существующие публикации считаются постами
    """
    KIND.create(op.get_bind(), checkfirst=True)
    op.add_column(
        TABLE,
        sa.Column(
            "kind",
            postgresql.ENUM(name="publication_kind", schema=SCHEMA, create_type=False),
            server_default="post",
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_publications_kind", TABLE, ["kind"], schema=SCHEMA)


def downgrade() -> None:
    """
    Убрать вид публикации
    """
    op.drop_index("ix_publications_kind", table_name=TABLE, schema=SCHEMA)
    op.drop_column(TABLE, "kind", schema=SCHEMA)
    KIND.drop(op.get_bind(), checkfirst=True)
