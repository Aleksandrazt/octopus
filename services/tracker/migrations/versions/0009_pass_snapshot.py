"""
Хранить в прошлом прохождении все поля того раза вместе со ссылками на дневник и пост
"""

import sqlalchemy as sa
from alembic import op

revision = "0009_pass_snapshot"
down_revision = "0008_item_passes"
branch_labels = None
depends_on = None

SCHEMA = "tracker"
COLUMNS = (
    ("season", sa.Integer()),
    ("progress", sa.Integer()),
    ("progress_total", sa.Integer()),
    ("platform", sa.String(length=100)),
    ("url", sa.Text()),
    ("recommended_by", sa.String(length=100)),
    ("diary_entry_id", sa.Uuid()),
    ("publication_id", sa.Uuid()),
)


def upgrade() -> None:
    """
    Добавить прогресс, платформу, ссылку, рекомендацию и ссылки на дневник и пост
    """
    for name, type_ in COLUMNS:
        op.add_column("passes", sa.Column(name, type_, nullable=True), schema=SCHEMA)


def downgrade() -> None:
    """
    Убрать добавленные поля прошлого прохождения
    """
    for name, _ in reversed(COLUMNS):
        op.drop_column("passes", name, schema=SCHEMA)
