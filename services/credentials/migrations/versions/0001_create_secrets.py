"""
Создать таблицу зашифрованных записей
"""

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum
from services.credentials.enums import SecretKind

revision = "0001_create_secrets"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "credentials"


def upgrade() -> None:
    """
    Создать перечисление видов и таблицу записей
    """
    op.create_table(
        "secrets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("kind", pg_enum(SecretKind, "secret_kind", SCHEMA), nullable=False),
        sa.Column("key", sa.String(200), nullable=True, unique=True),
        sa.Column("username", sa.Text(), nullable=True),
        sa.Column("url", sa.Text(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "allowed_services",
            sa.ARRAY(sa.String(50)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column("key_id", sa.String(50), nullable=False),
        sa.Column("nonce", sa.LargeBinary(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_secrets_name_not_blank"),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить таблицу и перечисление видов
    """
    op.drop_table("secrets", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.secret_kind")
