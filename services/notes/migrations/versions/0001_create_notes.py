"""
Создать папки, записи (заметки, идеи, долгосрочные планы) и шаги
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import TSVECTOR

from services.common.db.types import pg_enum
from services.notes.enums import GoalStatus, Horizon, NoteKind

revision = "0001_create_notes"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "notes"
KIND = pg_enum(NoteKind, "note_kind", SCHEMA)
GOAL_STATUS = pg_enum(GoalStatus, "goal_status", SCHEMA)
HORIZON = pg_enum(Horizon, "goal_horizon", SCHEMA)
SEARCH_VECTOR = (
    "setweight(to_tsvector('russian', coalesce(title, '')), 'A') || "
    "setweight(to_tsvector('russian', body), 'B')"
)


def timestamps() -> list[sa.Column]:
    """
    Время создания и изменения записи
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
    Создать перечисления, таблицы и индексы поиска
    """
    op.create_table(
        "folders",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        *timestamps(),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_folders_name_not_blank"),
        schema=SCHEMA,
    )
    op.create_index(
        "uq_folders_name", "folders", [sa.text("lower(name)")], unique=True, schema=SCHEMA
    )
    op.create_table(
        "items",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("kind", KIND, server_default="note", nullable=False),
        sa.Column("title", sa.String(200), nullable=True),
        sa.Column("body", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "folder_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.folders.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("tags", sa.ARRAY(sa.String(50)), server_default=sa.text("'{}'"), nullable=False),
        sa.Column("pinned", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("archived", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("day_plan", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("goal_status", GOAL_STATUS, nullable=True),
        sa.Column("horizon", HORIZON, nullable=True),
        sa.Column("target_date", sa.Date(), nullable=True),
        sa.Column(
            "search_vector", TSVECTOR(), sa.Computed(SEARCH_VECTOR, persisted=True), nullable=False
        ),
        *timestamps(),
        sa.CheckConstraint(
            "title IS NULL OR length(trim(title)) > 0", name="ck_items_title_not_blank"
        ),
        sa.CheckConstraint(
            "length(trim(coalesce(title, ''))) > 0 OR length(trim(body)) > 0",
            name="ck_items_has_content",
        ),
        sa.CheckConstraint(
            "kind = 'goal' OR (goal_status IS NULL AND horizon IS NULL AND target_date IS NULL)",
            name="ck_items_goal_fields_only_for_goal",
        ),
        sa.CheckConstraint(
            "kind <> 'goal' OR goal_status IS NOT NULL", name="ck_items_goal_has_status"
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_items_folder_id", "items", ["folder_id"], schema=SCHEMA)
    op.create_index("ix_items_tags", "items", ["tags"], schema=SCHEMA, postgresql_using="gin")
    op.create_index(
        "ix_items_search_vector",
        "items",
        ["search_vector"],
        schema=SCHEMA,
        postgresql_using="gin",
    )
    op.create_table(
        "steps",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column(
            "note_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("text", sa.String(500), nullable=False),
        sa.Column("done", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("day_plan", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        *timestamps(),
        sa.CheckConstraint("length(trim(text)) > 0", name="ck_steps_text_not_blank"),
        schema=SCHEMA,
    )
    op.create_index("ix_steps_note_id", "steps", ["note_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицы и перечисления заметок
    """
    op.drop_table("steps", schema=SCHEMA)
    op.drop_table("items", schema=SCHEMA)
    op.drop_table("folders", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.goal_horizon")
    op.execute(f"DROP TYPE {SCHEMA}.goal_status")
    op.execute(f"DROP TYPE {SCHEMA}.note_kind")
