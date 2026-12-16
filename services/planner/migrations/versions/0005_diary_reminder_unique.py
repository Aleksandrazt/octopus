"""
Одно напоминание дневника с той же ссылкой в день: уникальный индекс вместо проверки в коде
"""

from alembic import op

revision = "0005_diary_reminder_unique"
down_revision = "0004_diary_source"
branch_labels = None
depends_on = None

SCHEMA = "planner"
INDEX = "uq_items_diary_reminder_day"


def upgrade() -> None:
    """
    Убрать повторы напоминаний, оставив самое раннее в дне, и создать индекс
    """
    op.execute(
        f"""
        DELETE FROM {SCHEMA}.items AS item
        USING {SCHEMA}.items AS kept
        WHERE item.source = 'diary'
          AND kept.source = 'diary'
          AND item.day = kept.day
          AND item.source_ref = kept.source_ref
          AND (item.position, item.id) > (kept.position, kept.id)
        """
    )
    op.create_index(
        INDEX,
        "items",
        ["day", "source_ref"],
        unique=True,
        schema=SCHEMA,
        postgresql_where="source = 'diary'",
    )


def downgrade() -> None:
    """
    Удалить индекс
    """
    op.drop_index(INDEX, table_name="items", schema=SCHEMA)
