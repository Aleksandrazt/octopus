"""
Скриншоты к записям командного центра: файлы лежат в томе, здесь их порядок и тип
"""

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0003_task_images"
down_revision = "0002_tasks_by_area"
branch_labels = None
depends_on = None

SCHEMA: Final = "roadmap"


def upgrade() -> None:
    """
    Создать таблицу скриншотов записей
    """
    op.create_table(
        "task_images",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "task_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.tasks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("size > 0", name="ck_task_images_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_task_images_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index("ix_task_images_task_id", "task_images", ["task_id", "position"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицу скриншотов; файлы в томе остаются
    """
    op.drop_index("ix_task_images_task_id", table_name="task_images", schema=SCHEMA)
    op.drop_table("task_images", schema=SCHEMA)
