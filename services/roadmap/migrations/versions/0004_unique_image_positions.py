"""
Уникальное место скриншота в записи: прежние повторы мест перенумеровываются по порядку
"""

from typing import Final

from alembic import op

revision = "0004_unique_image_positions"
down_revision = "0003_task_images"
branch_labels = None
depends_on = None

SCHEMA: Final = "roadmap"
TABLE: Final = "task_images"
OLD_INDEX: Final = "ix_task_images_task_id"
UNIQUE_INDEX: Final = "uq_task_images_task_position"
COLUMNS: Final = ["task_id", "position"]


def upgrade() -> None:
    """
    Пронумеровать скриншоты каждой записи подряд и запретить одинаковые места
    """
    op.drop_index(OLD_INDEX, table_name=TABLE, schema=SCHEMA)
    op.execute(
        f"""
        UPDATE {SCHEMA}.{TABLE} AS image
        SET position = ordered.position
        FROM (
            SELECT
                id,
                row_number() OVER (
                    PARTITION BY task_id ORDER BY position, created_at, id
                ) - 1 AS position
            FROM {SCHEMA}.{TABLE}
        ) AS ordered
        WHERE image.id = ordered.id AND image.position <> ordered.position
        """
    )
    op.create_index(UNIQUE_INDEX, TABLE, COLUMNS, unique=True, schema=SCHEMA)


def downgrade() -> None:
    """
    Вернуть неуникальный индекс; новая нумерация мест остаётся
    """
    op.drop_index(UNIQUE_INDEX, table_name=TABLE, schema=SCHEMA)
    op.create_index(OLD_INDEX, TABLE, COLUMNS, schema=SCHEMA)
