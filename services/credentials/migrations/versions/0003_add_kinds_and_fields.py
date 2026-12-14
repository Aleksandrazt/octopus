"""
Добавить виды вебхука, сервера и произвольной записи и открытые доп. поля
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0003_add_kinds_and_fields"
down_revision = "0002_add_group_and_source"
branch_labels = None
depends_on = None

SCHEMA = "credentials"
TABLE = "secrets"
NEW_KINDS = ("webhook", "server", "custom")


def upgrade() -> None:
    """
    Расширить перечисление видов и добавить колонку доп. полей
    """
    for kind in NEW_KINDS:
        op.execute(f"ALTER TYPE {SCHEMA}.secret_kind ADD VALUE IF NOT EXISTS '{kind}'")
    op.add_column(
        TABLE,
        sa.Column("fields", JSONB(), server_default=sa.text("'[]'"), nullable=False),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить колонку доп. полей; значения перечисления PostgreSQL удалить не умеет

    Новые виды остаются в типе secret_kind. Код до этой миграции их не знает, поэтому
    перед откатом записи видов webhook, server и custom нужно удалить или перевести,
    например в note.
    """
    op.drop_column(TABLE, "fields", schema=SCHEMA)
