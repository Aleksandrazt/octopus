"""
Создать работы, их изображения, залы и развеску работ по залам
"""

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum
from services.museum.enums import WorkKind

revision = "0001_create_museum"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "museum"
KIND = pg_enum(WorkKind, "work_kind", SCHEMA)
CENTURY_IN_RANGE = "century IS NULL OR (century BETWEEN -50 AND 30 AND century <> 0)"


def created_at() -> sa.Column:
    """
    Время создания строки
    """
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def updated_at() -> sa.Column:
    """
    Время последнего изменения строки
    """
    return sa.Column(
        "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def not_blank(column: str, table: str, *, optional: bool = False) -> sa.CheckConstraint:
    """
    Ограничение «строка не пустая»; для необязательной колонки допускается NULL
    """
    condition = f"length(trim({column})) > 0"
    if optional:
        condition = f"{column} IS NULL OR {condition}"
    return sa.CheckConstraint(condition, name=f"ck_{table}_{column}_not_blank")


def work_fk(ondelete: str) -> sa.ForeignKey:
    """
    Ссылка на работу
    """
    return sa.ForeignKey(f"{SCHEMA}.works.id", ondelete=ondelete)


def upgrade() -> None:
    """
    Создать перечисление видов работ, таблицы и индексы
    """
    op.create_table(
        "works",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("author", sa.String(200), nullable=True),
        sa.Column("kind", KIND, server_default="painting", nullable=False),
        sa.Column("era", sa.String(100), nullable=True),
        sa.Column("century", sa.SmallInteger(), nullable=True),
        sa.Column("seen_at", sa.String(300), nullable=True),
        sa.Column("seen_on", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), server_default="", nullable=False),
        sa.Column("tags", sa.ARRAY(sa.String(50)), server_default=sa.text("'{}'"), nullable=False),
        created_at(),
        updated_at(),
        not_blank("title", "works"),
        not_blank("author", "works", optional=True),
        not_blank("era", "works", optional=True),
        not_blank("seen_at", "works", optional=True),
        sa.CheckConstraint(CENTURY_IN_RANGE, name="ck_works_century_in_range"),
        schema=SCHEMA,
    )
    op.create_index("ix_works_author", "works", [sa.text("lower(author)")], schema=SCHEMA)
    op.create_index("ix_works_tags", "works", ["tags"], postgresql_using="gin", schema=SCHEMA)
    op.create_index("ix_works_century", "works", ["century"], schema=SCHEMA)
    op.create_table(
        "work_images",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("work_id", sa.Uuid(), work_fk("CASCADE"), nullable=False),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("caption", sa.String(1000), nullable=True),
        created_at(),
        sa.CheckConstraint("size > 0", name="ck_work_images_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_work_images_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index("ix_work_images_work_id", "work_images", ["work_id", "position"], schema=SCHEMA)
    op.create_table(
        "halls",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("cover_work_id", sa.Uuid(), work_fk("SET NULL"), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        created_at(),
        updated_at(),
        not_blank("title", "halls"),
        sa.CheckConstraint("position >= 0", name="ck_halls_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_table(
        "hall_works",
        sa.Column(
            "hall_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.halls.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("work_id", sa.Uuid(), work_fk("CASCADE"), primary_key=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("caption", sa.String(1000), nullable=True),
        created_at(),
        sa.CheckConstraint("position >= 0", name="ck_hall_works_position_not_negative"),
        not_blank("caption", "hall_works", optional=True),
        schema=SCHEMA,
    )
    op.create_index("ix_hall_works_work_id", "hall_works", ["work_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицы музея и перечисление видов работ
    """
    for table in ("hall_works", "halls", "work_images", "works"):
        op.drop_table(table, schema=SCHEMA)
    KIND.drop(op.get_bind(), checkfirst=True)
