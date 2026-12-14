"""
Добавить группу и источник записи
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_add_group_and_source"
down_revision = "0001_create_secrets"
branch_labels = None
depends_on = None

SCHEMA = "credentials"
TABLE = "secrets"
GROUP_INDEX = "ix_credentials_secrets_group_name"


def upgrade() -> None:
    """
    Добавить необязательные колонки группы и источника и индекс по группе
    """
    op.add_column(TABLE, sa.Column("group_name", sa.String(100), nullable=True), schema=SCHEMA)
    op.add_column(TABLE, sa.Column("source", sa.Text(), nullable=True), schema=SCHEMA)
    op.create_index(GROUP_INDEX, TABLE, ["group_name"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить индекс и колонки группы и источника
    """
    op.drop_index(GROUP_INDEX, table_name=TABLE, schema=SCHEMA)
    op.drop_column(TABLE, "source", schema=SCHEMA)
    op.drop_column(TABLE, "group_name", schema=SCHEMA)
