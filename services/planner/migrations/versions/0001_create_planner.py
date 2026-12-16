"""
Создать таблицы дел на день, регулярных дел и пропусков повторений
"""

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum
from services.planner.enums import Frequency, PlanSource

revision = "0001_create_planner"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "planner"
FREQUENCY = pg_enum(Frequency, "routine_frequency", SCHEMA)
SOURCE = pg_enum(PlanSource, "plan_source", SCHEMA)
TITLE_NOT_BLANK = "length(trim(title)) > 0"
TIME_ORDER = "end_time IS NULL OR (start_time IS NOT NULL AND end_time > start_time)"


def timestamps() -> list[sa.Column]:
    """
    Колонки времени создания и изменения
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
    Создать перечисления и таблицы планов на день
    """
    op.create_table(
        "routines",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column("frequency", FREQUENCY, nullable=False),
        sa.Column("every", sa.SmallInteger(), server_default="1", nullable=False),
        sa.Column(
            "weekdays",
            sa.ARRAY(sa.SmallInteger()),
            server_default=sa.text("'{}'::smallint[]"),
            nullable=False,
        ),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        *timestamps(),
        sa.CheckConstraint(TITLE_NOT_BLANK, name="ck_routines_title_not_blank"),
        sa.CheckConstraint(TIME_ORDER, name="ck_routines_time_order"),
        sa.CheckConstraint("every BETWEEN 1 AND 365", name="ck_routines_every_range"),
        sa.CheckConstraint(
            "end_date IS NULL OR end_date >= start_date", name="ck_routines_date_order"
        ),
        sa.CheckConstraint(
            "frequency <> 'weekly' OR cardinality(weekdays) > 0",
            name="ck_routines_weekly_has_days",
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "items",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column("done", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.Column("source", SOURCE, server_default="manual", nullable=False),
        sa.Column("source_ref", sa.String(200), nullable=True),
        sa.Column(
            "routine_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.routines.id", ondelete="SET NULL"),
            nullable=True,
        ),
        *timestamps(),
        sa.CheckConstraint(TITLE_NOT_BLANK, name="ck_items_title_not_blank"),
        sa.CheckConstraint(TIME_ORDER, name="ck_items_time_order"),
        sa.UniqueConstraint("routine_id", "day", name="uq_items_routine_day"),
        schema=SCHEMA,
    )
    op.create_index("ix_items_day", "items", ["day"], schema=SCHEMA)
    op.create_table(
        "routine_skips",
        sa.Column(
            "routine_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.routines.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("day", sa.Date(), primary_key=True),
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить таблицы и перечисления планов на день
    """
    op.drop_table("routine_skips", schema=SCHEMA)
    op.drop_table("items", schema=SCHEMA)
    op.drop_table("routines", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.plan_source")
    op.execute(f"DROP TYPE {SCHEMA}.routine_frequency")
