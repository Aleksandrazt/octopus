"""
Добавить вид «плейлист»: серии роликов YouTube с лекциями и прохождениями
"""

from alembic import op

revision = "0003_add_playlist_kind"
down_revision = "0002_creator_rank_nulls_last"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """
    Добавить значение в перечисление видов; в новой базе оно уже есть с первой миграции
    """
    op.execute("ALTER TYPE tracker.title_kind ADD VALUE IF NOT EXISTS 'playlist'")


def downgrade() -> None:
    """
    Значение перечисления PostgreSQL удалить нельзя, поэтому откат его оставляет
    """
