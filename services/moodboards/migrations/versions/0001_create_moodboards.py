"""
Создать папки и мудборды
"""

import sqlalchemy as sa
from alembic import op

revision = "0001_create_moodboards"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "moodboards"


def timestamp(name: str) -> sa.Column:
    """
    Время, которое по умолчанию ставит база
    """
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


def upgrade() -> None:
    """
    Создать таблицы и индексы
    """
    op.create_table(
        "folders",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        timestamp("created_at"),
        timestamp("updated_at"),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_folders_title_not_blank"),
        sa.CheckConstraint("position >= 0", name="ck_folders_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_table(
        "boards",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("notes", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "folder_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.folders.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("tracker_item_id", sa.Uuid(), nullable=True),
        sa.Column("made_on", sa.Date(), nullable=True),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        timestamp("created_at"),
        timestamp("updated_at"),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_boards_title_not_blank"),
        sa.CheckConstraint("size > 0", name="ck_boards_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_boards_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index("ix_boards_folder_id", "boards", ["folder_id", "position"], schema=SCHEMA)
    op.create_index("ix_boards_tracker_item_id", "boards", ["tracker_item_id"], schema=SCHEMA)
    op.create_index("ix_boards_sha256", "boards", ["sha256"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицы мудбордов
    """
    op.drop_table("boards", schema=SCHEMA)
    op.drop_table("folders", schema=SCHEMA)
