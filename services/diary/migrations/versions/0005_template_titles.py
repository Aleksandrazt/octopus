"""
Добавить шаблон заголовка типам записей и замер бёдер в «Состояние тела»
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0005_template_titles"
down_revision = "0004_entry_templates"
branch_labels = None
depends_on = None

SCHEMA = "diary"
BODY_ID = "0d1a0000-0000-4000-8000-000000000004"
HIPS = {"id": "hips", "label": "Бёдра", "kind": "number", "unit": "см", "columns": None}

# Заголовки типов по умолчанию из 0004_entry_templates; у цитаты заголовка нет
DEFAULT_TITLES = {
    "0d1a0000-0000-4000-8000-000000000002": "{Подо что танцую}",
    "0d1a0000-0000-4000-8000-000000000003": "{Что пою или играю}",
    BODY_ID: "Замер от {дата}",
    "0d1a0000-0000-4000-8000-000000000005": "Тренировка {дата}",
}

templates = sa.table(
    "templates",
    sa.column("id", sa.Uuid()),
    sa.column("fields", JSONB()),
    sa.column("title_pattern", sa.String(200)),
    schema=SCHEMA,
)


def upgrade() -> None:
    """
    Добавить столбец шаблона заголовка и заполнить его у типов по умолчанию

    Типы, которые пользователь уже успел изменить, не трогаются: заголовок ставится
    только пустому шаблону, а бёдра добавляются, если такого поля ещё нет.
    """
    op.add_column(
        "templates", sa.Column("title_pattern", sa.String(200), nullable=True), schema=SCHEMA
    )
    for template_id, pattern in DEFAULT_TITLES.items():
        op.execute(
            templates.update()
            .where(templates.c.id == sa.literal(template_id, sa.Uuid()))
            .where(templates.c.title_pattern.is_(None))
            .values(title_pattern=pattern)
        )
    # Поле передаётся строкой JSON с приведением типа: так миграция печатается и в SQL
    hips = sa.cast(sa.literal(json.dumps([HIPS]), sa.Text), JSONB)
    op.execute(
        templates.update()
        .where(templates.c.id == sa.literal(BODY_ID, sa.Uuid()))
        .where(
            ~templates.c.fields.contains(sa.cast(sa.literal('[{"id": "hips"}]', sa.Text), JSONB))
        )
        .values(fields=templates.c.fields.concat(hips))
    )


def downgrade() -> None:
    """
    Убрать шаблон заголовка; поле «Бёдра» остаётся, как и значения в записях
    """
    op.drop_column("templates", "title_pattern", schema=SCHEMA)
