"""
Создать таблицу связей проектов с проектами Битрикс24
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_project_bitrix_groups"
down_revision = "0001_create_projects"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """
    Создать таблицу связей и индекс поиска по проекту Битрикс24
    """
    op.create_table(
        "project_bitrix_groups",
        sa.Column(
            "project_id",
            sa.Uuid(),
            sa.ForeignKey("development.projects.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("group_id", sa.Integer(), primary_key=True),
        sa.Column("group_name", sa.Text(), server_default="", nullable=False),
        sa.CheckConstraint("group_id > 0", name="ck_project_bitrix_groups_group_id_positive"),
        schema="development",
    )
    op.create_index(
        "ix_development_project_bitrix_groups_group_id",
        "project_bitrix_groups",
        ["group_id"],
        schema="development",
    )


def downgrade() -> None:
    """
    Удалить таблицу связей
    """
    op.drop_index(
        "ix_development_project_bitrix_groups_group_id",
        table_name="project_bitrix_groups",
        schema="development",
    )
    op.drop_table("project_bitrix_groups", schema="development")
