"""
Создать таблицу проектов Development
"""

import sqlalchemy as sa
from alembic import op

revision = "0001_create_projects"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    """
    Создать таблицу проектов
    """
    op.create_table(
        "projects",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("local_path", sa.Text(), nullable=False),
        sa.Column("repository", sa.Text(), nullable=True),
        sa.Column("default_branch", sa.Text(), server_default="main", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_projects_name_not_blank"),
        sa.CheckConstraint("length(trim(local_path)) > 0", name="ck_projects_local_path_not_blank"),
        schema="development",
    )


def downgrade() -> None:
    """
    Удалить таблицу проектов
    """
    op.drop_table("projects", schema="development")
