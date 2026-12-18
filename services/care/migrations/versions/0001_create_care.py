"""
Создать таблицы ухода за кожей, средств, лекарств, отметок о приёме и рецептов
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY, JSONB

from services.care.enums import CarePeriod, MedicineKind
from services.common.db.types import pg_enum

revision = "0001_create_care"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "care"
PERIOD = pg_enum(CarePeriod, "care_period", SCHEMA)
KIND = pg_enum(MedicineKind, "medicine_kind", SCHEMA)


def uuid_key() -> sa.Column:
    """
    Первичный ключ UUID, который выдаёт база
    """
    return sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True)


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


def create_skin_steps() -> None:
    """
    Шаги ухода за кожей по дням недели
    """
    op.create_table(
        "skin_steps",
        uuid_key(),
        sa.Column("weekday", sa.SmallInteger(), nullable=False),
        sa.Column("period", PERIOD, nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("accent", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.CheckConstraint("weekday BETWEEN 1 AND 7", name="ck_skin_steps_weekday"),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_skin_steps_title_not_blank"),
        sa.CheckConstraint("position >= 0", name="ck_skin_steps_position_not_negative"),
        sa.UniqueConstraint("weekday", "period", "position", name="uq_skin_steps_slot_position"),
        schema=SCHEMA,
    )


def create_products() -> None:
    """
    Средства ухода
    """
    op.create_table(
        "skin_products",
        uuid_key(),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("purpose", sa.String(100), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("in_use", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        *timestamps(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_skin_products_title_not_blank"),
        schema=SCHEMA,
    )


def create_medicines() -> None:
    """
    Лекарства с расписанием и отметки о приёме
    """
    op.create_table(
        "medicines",
        uuid_key(),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("kind", KIND, server_default="vitamin", nullable=False),
        sa.Column("dose", sa.String(200), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("times", ARRAY(sa.Time()), server_default=sa.text("'{}'"), nullable=False),
        sa.Column(
            "weekdays",
            ARRAY(sa.SmallInteger()),
            server_default=sa.text("'{}'::smallint[]"),
            nullable=False,
        ),
        sa.Column("starts_on", sa.Date(), nullable=True),
        sa.Column("ends_on", sa.Date(), nullable=True),
        sa.Column("active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        *timestamps(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_medicines_title_not_blank"),
        sa.CheckConstraint(
            "starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on",
            name="ck_medicines_course_order",
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "intakes",
        uuid_key(),
        sa.Column(
            "medicine_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.medicines.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("dose_time", sa.Time(), nullable=False),
        sa.Column(
            "taken_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("medicine_id", "day", "dose_time", name="uq_intakes_dose"),
        schema=SCHEMA,
    )
    op.create_index("ix_intakes_day", "intakes", ["day"], schema=SCHEMA)


def create_recipes() -> None:
    """
    Рецепты с продуктами и шагами
    """
    op.create_table(
        "recipes",
        uuid_key(),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("servings", sa.SmallInteger(), nullable=True),
        sa.Column("cook_minutes", sa.Integer(), nullable=True),
        sa.Column("ingredients", JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("steps", JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        *timestamps(),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_recipes_title_not_blank"),
        sa.CheckConstraint("servings IS NULL OR servings > 0", name="ck_recipes_servings_positive"),
        sa.CheckConstraint(
            "cook_minutes IS NULL OR cook_minutes > 0", name="ck_recipes_cook_minutes_positive"
        ),
        schema=SCHEMA,
    )


def upgrade() -> None:
    """
    Создать перечисления и таблицы раздела
    """
    create_skin_steps()
    create_products()
    create_medicines()
    create_recipes()


def downgrade() -> None:
    """
    Удалить таблицы и перечисления раздела
    """
    for table in ("recipes", "intakes", "medicines", "skin_products", "skin_steps"):
        op.drop_table(table, schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.medicine_kind")
    op.execute(f"DROP TYPE {SCHEMA}.care_period")
