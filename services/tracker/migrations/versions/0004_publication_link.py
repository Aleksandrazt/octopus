"""
Связать позицию трекера с заготовкой поста в Publications
"""

import sqlalchemy as sa
from alembic import op

revision = "0004_publication_link"
down_revision = "0003_add_playlist_kind"
branch_labels = None
depends_on = None

SCHEMA = "tracker"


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
