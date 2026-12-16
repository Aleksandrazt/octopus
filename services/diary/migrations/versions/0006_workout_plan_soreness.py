"""
Добавить тип записи на следующий день, группы мышц и раздельный вес в «Спорт» и тип «Крепатура»
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, insert

revision = "0006_workout_plan_soreness"
down_revision = "0005_template_titles"
branch_labels = None
depends_on = None

SCHEMA = "diary"
SPORT_ID = "0d1a0000-0000-4000-8000-000000000005"
SORENESS_ID = "0d1a0000-0000-4000-8000-000000000006"
MUSCLE_GROUPS = ["Ноги", "Руки", "Пресс", "Спина"]
SORENESS_LEVELS = ["нет", "лёгкая", "сильная"]


def column(column_id: str, label: str, kind: str, unit: str | None = None) -> dict:
    """
    Колонка списка в том виде, в каком её хранит шаблон
    """
    return {"id": column_id, "label": label, "kind": kind, "unit": unit}


NAME = column("name", "Упражнение", "text")
SETS = column("sets", "Подходы", "number")
REPS = column("reps", "Повторы", "number")
WEIGHT = column("weight", "Рабочий вес", "number", "кг")

# Поля «Спорт» из 0004_entry_templates: обновляются, только если пользователь их не менял
SPORT_FIELDS_BEFORE = [
    {
        "id": "exercises",
        "label": "Упражнения",
        "kind": "list",
        "unit": None,
        "columns": [NAME, SETS, REPS, WEIGHT],
    }
]
SPORT_FIELDS = [
    {
        "id": "exercises",
        "label": "Упражнения",
        "kind": "list",
        "unit": None,
        "columns": [
            NAME,
            {**column("group", "Группа мышц", "choice"), "options": MUSCLE_GROUPS},
            SETS,
            REPS,
            WEIGHT,
            # Гантели в каждой руке в мёртвом жуке, а штанга в приседе — общий вес
            {
                **column("weight_mode", "Вес указан", "choice"),
                "options": ["общий", "на каждую руку"],
            },
        ],
        "group_by": "group",
        "preset": None,
    }
]
# Подписи полей совпадают с группами мышц «Спорт»: по ним сравнения сопоставляют крепатуру
SORENESS = {
    "id": SORENESS_ID,
    "name": "Крепатура",
    "display": "default",
    "required_media": None,
    "show_in_memories": False,
    "title_pattern": "Крепатура {дата}",
    "fields": [
        {
            "id": f"sore_{index}",
            "label": group,
            "kind": "choice",
            "unit": None,
            "columns": None,
            "options": SORENESS_LEVELS,
        }
        for index, group in enumerate(MUSCLE_GROUPS, start=1)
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
    sa.column("follow_up_template_id", sa.Uuid()),
    schema=SCHEMA,
)


def jsonb(value: object) -> sa.ColumnElement:
    """
    Значение JSONB строкой с приведением типа: так миграция печатается и в SQL
    """
    return sa.cast(sa.literal(json.dumps(value, ensure_ascii=False), sa.Text), JSONB)


def upgrade() -> None:
    """
    Добавить ссылку на тип записи следующего дня, тип «Крепатура» и группы мышц в «Спорт»

    Изменённые пользователем типы не трогаются: поля «Спорт» меняются, только если
    совпадают с полями по умолчанию, а «Крепатура» не создаётся, если название занято.
    Напоминание о крепатуре ставится «Спорту», только если у него ещё нет своего.
    """
    op.add_column(
        "templates", sa.Column("follow_up_template_id", sa.Uuid(), nullable=True), schema=SCHEMA
    )
    op.create_foreign_key(
        "templates_follow_up_template_id_fkey",
        "templates",
        "templates",
        ["follow_up_template_id"],
        ["id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
        ondelete="SET NULL",
    )
    op.execute(
        insert(templates)
        .values({**SORENESS, "fields": jsonb(SORENESS["fields"])})
        .on_conflict_do_nothing()
    )
    sport = sa.literal(SPORT_ID, sa.Uuid())
    op.execute(
        templates.update()
        .where(templates.c.id == sport)
        .where(templates.c.fields == jsonb(SPORT_FIELDS_BEFORE))
        .values(fields=jsonb(SPORT_FIELDS))
    )
    soreness_exists = (
        sa.select(templates.c.id)
        .where(templates.c.id == sa.literal(SORENESS_ID, sa.Uuid()))
        .exists()
    )
    op.execute(
        templates.update()
        .where(templates.c.id == sport)
        .where(templates.c.follow_up_template_id.is_(None))
        .where(soreness_exists)
        .values(follow_up_template_id=sa.literal(SORENESS_ID, sa.Uuid()))
    )


def downgrade() -> None:
    """
    Убрать ссылку на тип следующего дня, вернуть «Спорт» и убрать «Крепатуру» без записей

    Прежняя версия не знает выбора вариантов: изменённые пользователем типы с выбором
    нужно поправить вручную.
    """
    sport = sa.literal(SPORT_ID, sa.Uuid())
    op.execute(
        templates.update()
        .where(templates.c.id == sport)
        .where(templates.c.fields == jsonb(SPORT_FIELDS))
        .values(fields=jsonb(SPORT_FIELDS_BEFORE))
    )
    entries = sa.table("entries", sa.column("template_id", sa.Uuid()), schema=SCHEMA)
    soreness = sa.literal(SORENESS_ID, sa.Uuid())
    op.execute(
        templates.delete()
        .where(templates.c.id == soreness)
        .where(~sa.select(entries.c.template_id).where(entries.c.template_id == soreness).exists())
    )
    op.drop_constraint(
        "templates_follow_up_template_id_fkey", "templates", schema=SCHEMA, type_="foreignkey"
    )
    op.drop_column("templates", "follow_up_template_id", schema=SCHEMA)
