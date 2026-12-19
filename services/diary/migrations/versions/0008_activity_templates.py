"""
Добавить признак типа «засчитывается как активность» и служебный тип «Ачивка»
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, insert

revision = "0008_activity_templates"
down_revision = "0007_photo_tags_without_hash"
branch_labels = None
depends_on = None

SCHEMA = "diary"
ACHIEVEMENT_ID = "0d1a0000-0000-4000-8000-000000000007"
# Записи о полученных ачивках пишет сервис Achievements. Сами они не активность:
# иначе они засчитывались бы в ачивки дневника и открывали новые
ACHIEVEMENT = {
    "id": ACHIEVEMENT_ID,
    "name": "Ачивка",
    "display": "default",
    "required_media": None,
    "show_in_memories": False,
    "title_pattern": None,
    "counts_as_activity": False,
    "fields": [
        {
            "id": "section",
            "label": "Раздел",
            "kind": "text",
            "unit": None,
            "columns": None,
            "options": None,
        }
    ],
}

templates = sa.table(
    "templates",
    sa.column("id", sa.Uuid()),
    sa.column("name", sa.String(100)),
    sa.column("fields", JSONB()),
    sa.column("show_in_memories", sa.Boolean()),
    sa.column("required_media", sa.String(10)),
    sa.column("display", sa.String(10)),
    sa.column("title_pattern", sa.String(200)),
    sa.column("counts_as_activity", sa.Boolean()),
    schema=SCHEMA,
)


def jsonb(value: object) -> sa.ColumnElement:
    """
    Значение JSONB строкой с приведением типа: так миграция печатается и в SQL
    """
    return sa.cast(sa.literal(json.dumps(value, ensure_ascii=False), sa.Text), JSONB)


def upgrade() -> None:
    """
    Добавить признак активности и тип «Ачивка»; занятое название тип не создаёт
    """
    op.add_column(
        "templates",
        sa.Column("counts_as_activity", sa.Boolean(), server_default=sa.true(), nullable=False),
        schema=SCHEMA,
    )
    op.execute(
        insert(templates)
        .values({**ACHIEVEMENT, "fields": jsonb(ACHIEVEMENT["fields"])})
        .on_conflict_do_nothing()
    )


def downgrade() -> None:
    """
    Убрать тип «Ачивка», если по нему нет записей, и признак активности
    """
    entries = sa.table("entries", sa.column("template_id", sa.Uuid()), schema=SCHEMA)
    achievement = sa.literal(ACHIEVEMENT_ID, sa.Uuid())
    used = sa.select(entries.c.template_id).where(entries.c.template_id == achievement).exists()
    op.execute(templates.delete().where(templates.c.id == achievement).where(~used))
    op.drop_column("templates", "counts_as_activity", schema=SCHEMA)
