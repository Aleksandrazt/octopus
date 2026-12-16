"""
Создать таблицу наборов переменных окружения проектов
"""

import sqlalchemy as sa
from alembic import op

revision = "0005_env_sets"
down_revision = "0004_add_link_kind"
branch_labels = None
depends_on = None

SCHEMA = "credentials"


def upgrade() -> None:
    """
    Создать таблицу наборов env с уникальным названием внутри проекта
    """
    op.create_table(
        "env_sets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("target", sa.String(256), nullable=False),
        sa.Column("keys", sa.ARRAY(sa.Text()), server_default=sa.text("'{}'"), nullable=False),
        sa.Column("key_id", sa.String(50), nullable=False),
        sa.Column("nonce", sa.LargeBinary(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_env_sets_name_not_blank"),
        sa.CheckConstraint("length(trim(target)) > 0", name="ck_env_sets_target_not_blank"),
        sa.UniqueConstraint("project_id", "name", name="uq_env_sets_project_name"),
        schema=SCHEMA,
    )
    op.create_index("ix_credentials_env_sets_project_id", "env_sets", ["project_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу наборов env
    """
    op.drop_index("ix_credentials_env_sets_project_id", table_name="env_sets", schema=SCHEMA)
    op.drop_table("env_sets", schema=SCHEMA)
