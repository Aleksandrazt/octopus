"""
Добавить хеш файла фотографиям дневника
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_photo_sha256"
down_revision = "0002_photo_tags"
branch_labels = None
depends_on = None

SCHEMA = "diary"


def upgrade() -> None:
    """
    Добавить SHA-256 файла с индексом для поиска одинаковых файлов в одном дне

    Колонка пустая у уже загруженных фото: сервис досчитывает хеши после запуска,
    потому что файлы лежат в томе сервиса, а не в базе.
    """
    op.add_column("photos", sa.Column("sha256", sa.String(64), nullable=True), schema=SCHEMA)
    op.create_index("ix_photos_sha256", "photos", ["sha256"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить хеш файла
    """
    op.drop_index("ix_photos_sha256", "photos", schema=SCHEMA)
    op.drop_column("photos", "sha256", schema=SCHEMA)
