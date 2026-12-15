"""
Добавить теги фотографиям дневника
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_photo_tags"
down_revision = "0001_create_diary"
branch_labels = None
depends_on = None

SCHEMA = "diary"


def upgrade() -> None:
    """
    Добавить массив тегов с GIN-индексом для поиска фотографий по теме
    """
    op.add_column(
        "photos",
        sa.Column(
            "tags",
            sa.ARRAY(sa.String(50)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_photos_tags", "photos", ["tags"], schema=SCHEMA, postgresql_using="gin")


def downgrade() -> None:
    """
    Удалить теги фотографий
    """
    op.drop_index("ix_photos_tags", "photos", schema=SCHEMA)
    op.drop_column("photos", "tags", schema=SCHEMA)
