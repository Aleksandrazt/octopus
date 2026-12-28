"""
Обычный индекс мест скриншотов: перенос данных принимал разные скриншоты двух стендов
с одним местом за один и терял скриншот из архива
"""

from typing import Final

from alembic import op

revision = "0006_shared_image_positions"
down_revision = "0005_projects"
branch_labels = None
depends_on = None

SCHEMA: Final = "roadmap"
TABLE: Final = "task_images"
UNIQUE_INDEX: Final = "uq_task_images_task_position"
INDEX: Final = "ix_task_images_task_position"
COLUMNS: Final = ["task_id", "position"]


def upgrade() -> None:
    """
    Разрешить скриншотам одной записи одинаковые места
    """
    op.drop_index(UNIQUE_INDEX, table_name=TABLE, schema=SCHEMA)
    op.create_index(INDEX, TABLE, COLUMNS, schema=SCHEMA)


def downgrade() -> None:
    """
    Пронумеровать скриншоты каждой записи подряд и снова запретить одинаковые места
    """
    op.drop_index(INDEX, table_name=TABLE, schema=SCHEMA)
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
