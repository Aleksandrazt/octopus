"""
Создать таблицы частей, разделов, пунктов плана и карты этапов
"""

from enum import StrEnum

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum

revision = "0001_create_roadmap"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "roadmap"


class ItemStatus(StrEnum):
    """
    Состояние пункта плана на момент этой миграции
    """

    PLANNED = "planned"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    CANCELLED = "cancelled"


class ItemPriority(StrEnum):
    """
    Приоритет пункта на момент этой миграции
    """

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


STATUS = pg_enum(ItemStatus, "item_status", SCHEMA)
PRIORITY = pg_enum(ItemPriority, "item_priority", SCHEMA)


def id_column() -> sa.Column:
    """
    Первичный ключ UUID, который заполняет база
    """
    return sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True)


def position_column() -> sa.Column:
    """
    Порядок записи среди соседей
    """
    return sa.Column("position", sa.Integer(), server_default="0", nullable=False)


def timestamp_columns() -> list[sa.Column]:
    """
    Время создания и последнего изменения
    """
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    """
    Создать перечисления и таблицы плана
    """
    op.create_table(
        "parts",
        id_column(),
        sa.Column("title", sa.String(200), nullable=False),
        position_column(),
        *timestamp_columns(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_parts_title_not_blank"),
        sa.UniqueConstraint("title", name="uq_parts_title"),
        schema=SCHEMA,
    )
    op.create_table(
        "sections",
        id_column(),
        sa.Column(
            "part_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.parts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        position_column(),
        *timestamp_columns(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_sections_title_not_blank"),
        sa.UniqueConstraint("part_id", "title", name="uq_sections_part_title"),
        schema=SCHEMA,
    )
    op.create_table(
        "items",
        id_column(),
        sa.Column(
            "section_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.sections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("status", STATUS, server_default="planned", nullable=False),
        sa.Column("priority", PRIORITY, nullable=True),
        position_column(),
        *timestamp_columns(),
        sa.CheckConstraint("length(trim(text)) > 0", name="ck_items_text_not_blank"),
        schema=SCHEMA,
    )
    op.create_index("ix_items_section_position", "items", ["section_id", "position"], schema=SCHEMA)
    op.create_table(
        "stages",
        id_column(),
        sa.Column("title", sa.String(500), nullable=False),
        sa.Column("status", sa.String(500), nullable=False),
        sa.Column("result", sa.Text(), nullable=False),
        position_column(),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить таблицы и перечисления плана
    """
    op.drop_table("stages", schema=SCHEMA)
    op.drop_table("items", schema=SCHEMA)
    op.drop_table("sections", schema=SCHEMA)
    op.drop_table("parts", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.item_priority")
    op.execute(f"DROP TYPE {SCHEMA}.item_status")
