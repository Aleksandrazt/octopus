"""
Убрать решётку в начале сохранённых тегов фотографий дневника
"""

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0007_photo_tags_without_hash"
down_revision = "0006_workout_plan_soreness"
branch_labels = None
depends_on = None

# Решётка снимается один раз, как в clean_tag; повтор после снятия убирается с сохранением
# порядка первого появления; тег из одной решётки пропадает. Строки без тегов с решёткой
# не трогаются, поэтому повторный запуск ничего не меняет.
CLEAN_TAGS: Final = sa.text(
    """
    UPDATE diary.photos AS photo
    SET tags = ARRAY(
        SELECT cleaned.tag
        FROM (
            SELECT btrim(regexp_replace(source.tag, '^#', '')) AS tag, min(source.ord) AS first
            FROM unnest(photo.tags) WITH ORDINALITY AS source(tag, ord)
            GROUP BY 1
        ) AS cleaned
        WHERE cleaned.tag <> ''
        ORDER BY cleaned.first
    )
    WHERE EXISTS (SELECT FROM unnest(photo.tags) AS stored(tag) WHERE stored.tag LIKE '#%')
    """
)


def upgrade() -> None:
    """
    Привести сохранённые теги к виду, который принимает API: «#море» и «море» — один тег
    """
    op.execute(CLEAN_TAGS)


def downgrade() -> None:
    """
    Ничего не возвращать: прежнюю решётку у тега не восстановить, и она не нужна
    """
