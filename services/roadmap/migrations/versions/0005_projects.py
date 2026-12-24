"""
Проекты со своими частями: записи без проекта остаются в командном центре «Осьминога»
"""

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0005_projects"
down_revision = "0004_unique_image_positions"
branch_labels = None
depends_on = None

SCHEMA: Final = "roadmap"
TASKS: Final = "tasks"
PROJECT_FK: Final = "fk_tasks_project_id"
PROJECT_INDEX: Final = "ix_tasks_project_id"
AREAS_INDEX: Final = "ix_project_areas_project_position"


def created_at() -> sa.Column:
    """
    Время создания строки
    """
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def upgrade() -> None:
    """
    Создать проекты и их части и добавить записям необязательный проект
    """
    op.create_table(
        "projects",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        created_at(),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_projects_name_not_blank"),
        schema=SCHEMA,
    )
    op.create_table(
        "project_areas",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        created_at(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_project_areas_title_not_blank"),
        schema=SCHEMA,
    )
    op.create_index(AREAS_INDEX, "project_areas", ["project_id", "position"], schema=SCHEMA)
    op.add_column(TASKS, sa.Column("project_id", sa.Uuid(), nullable=True), schema=SCHEMA)
    op.create_foreign_key(
        PROJECT_FK,
        TASKS,
        "projects",
        ["project_id"],
        ["id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
        ondelete="CASCADE",
    )
    op.create_index(PROJECT_INDEX, TASKS, ["project_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить проекты вместе с их записями: без проекта они попали бы в планы «Осьминога»
    """
    op.execute(f"DELETE FROM {SCHEMA}.{TASKS} WHERE project_id IS NOT NULL")
    op.drop_index(PROJECT_INDEX, table_name=TASKS, schema=SCHEMA)
    op.drop_constraint(PROJECT_FK, TASKS, schema=SCHEMA, type_="foreignkey")
    op.drop_column(TASKS, "project_id", schema=SCHEMA)
    op.drop_index(AREAS_INDEX, table_name="project_areas", schema=SCHEMA)
    op.drop_table("project_areas", schema=SCHEMA)
    op.drop_table("projects", schema=SCHEMA)
