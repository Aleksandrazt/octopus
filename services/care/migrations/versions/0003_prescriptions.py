"""
Создать таблицы назначений врача и их фотографий
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_prescriptions"
down_revision = "0002_seed_skin_schedule"
branch_labels = None
depends_on = None

SCHEMA = "care"


def moment(name: str) -> sa.Column:
    """
    Время, которое по умолчанию ставит база
    """
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


def upgrade() -> None:
    """
    Создать назначения и фотографии, которые удаляются вместе с назначением
    """
    op.create_table(
        "prescriptions",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("doctor", sa.String(200), nullable=True),
        sa.Column("issued_on", sa.Date(), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=True),
        moment("created_at"),
        moment("updated_at"),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_prescriptions_title_not_blank"),
        schema=SCHEMA,
    )
    op.create_table(
        "prescription_images",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "prescription_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.prescriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        moment("created_at"),
        sa.CheckConstraint("size > 0", name="ck_prescription_images_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_prescription_images_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_prescription_images_position",
        "prescription_images",
        ["prescription_id", "position"],
        schema=SCHEMA,
    )


def downgrade() -> None:
    """
    Удалить фотографии и назначения
    """
    op.drop_table("prescription_images", schema=SCHEMA)
    op.drop_table("prescriptions", schema=SCHEMA)
