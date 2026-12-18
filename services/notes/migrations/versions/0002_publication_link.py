"""
Связать запись с заготовкой поста в Publications
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_publication_link"
down_revision = "0001_create_notes"
branch_labels = None
depends_on = None

SCHEMA = "notes"


def upgrade() -> None:
    """
    Добавить ссылку на заготовку публикации
    """
    op.add_column("items", sa.Column("publication_id", sa.Uuid(), nullable=True), schema=SCHEMA)


def downgrade() -> None:
    """
    Убрать ссылку на заготовку публикации
    """
    op.drop_column("items", "publication_id", schema=SCHEMA)
