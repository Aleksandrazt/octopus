"""
Добавить шаблоны особых записей, значения их полей в записях и типы по умолчанию
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, insert

revision = "0004_entry_templates"
down_revision = "0003_photo_sha256"
branch_labels = None
depends_on = None

SCHEMA = "diary"

# Типы записей по умолчанию; пользователь может их менять. Идентификаторы постоянные,
# чтобы повторная миграция на другой базе давала те же шаблоны
DEFAULT_TEMPLATES = [
    {
        "id": "0d1a0000-0000-4000-8000-000000000001",
        "name": "Цитата",
        "display": "quote",
        "required_media": None,
        "show_in_memories": False,
        "fields": [
            {"id": "author", "label": "Автор", "kind": "text", "unit": None, "columns": None},
            {"id": "source", "label": "Источник", "kind": "text", "unit": None, "columns": None},
        ],
    },
    {
        "id": "0d1a0000-0000-4000-8000-000000000002",
        "name": "Танцы",
        "display": "default",
        "required_media": "video",
        "show_in_memories": True,
        "fields": [
            {
                "id": "music",
                "label": "Подо что танцую",
                "kind": "text",
                "unit": None,
                "columns": None,
            }
        ],
    },
    {
        "id": "0d1a0000-0000-4000-8000-000000000003",
        "name": "Музыка",
        "display": "default",
        "required_media": "video",
        "show_in_memories": True,
        "fields": [
            {
                "id": "piece",
                "label": "Что пою или играю",
                "kind": "text",
                "unit": None,
                "columns": None,
            }
        ],
    },
    {
        "id": "0d1a0000-0000-4000-8000-000000000004",
        "name": "Состояние тела",
        "display": "default",
        "required_media": "photo",
        "show_in_memories": False,
        "fields": [
            {"id": "weight", "label": "Вес", "kind": "number", "unit": "кг", "columns": None},
            {"id": "waist", "label": "Талия", "kind": "number", "unit": "см", "columns": None},
        ],
    },
    {
        "id": "0d1a0000-0000-4000-8000-000000000005",
        "name": "Спорт",
        "display": "default",
        "required_media": None,
        "show_in_memories": False,
        "fields": [
            {
                "id": "exercises",
                "label": "Упражнения",
                "kind": "list",
                "unit": None,
                "columns": [
                    {"id": "name", "label": "Упражнение", "kind": "text", "unit": None},
                    {"id": "sets", "label": "Подходы", "kind": "number", "unit": None},
                    {"id": "reps", "label": "Повторы", "kind": "number", "unit": None},
                    {"id": "weight", "label": "Рабочий вес", "kind": "number", "unit": "кг"},
                ],
            }
        ],
    },
]


def upgrade() -> None:
    """
    Создать таблицу шаблонов с типами по умолчанию и привязать к ним записи

    Старые записи остаются обычными («Произвольная»).
    """
    templates = op.create_table(
        "templates",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("fields", JSONB(), server_default=sa.text("'[]'"), nullable=False),
        sa.Column("show_in_memories", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("required_media", sa.String(10), nullable=True),
        sa.Column("display", sa.String(10), server_default=sa.text("'default'"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
        schema=SCHEMA,
    )
    op.create_index(
        "ux_templates_name", "templates", [sa.text("lower(name)")], unique=True, schema=SCHEMA
    )
    # Поля передаются строкой JSON с приведением типа: так миграция печатается и в SQL
    rows = [
        {**template, "fields": sa.cast(sa.literal(json.dumps(template["fields"]), sa.Text), JSONB)}
        for template in DEFAULT_TEMPLATES
    ]
    op.execute(insert(templates).values(rows).on_conflict_do_nothing())
    op.add_column("entries", sa.Column("template_id", sa.Uuid(), nullable=True), schema=SCHEMA)
    op.add_column(
        "entries",
        sa.Column("values", JSONB(), server_default=sa.text("'{}'"), nullable=False),
        schema=SCHEMA,
    )
    op.create_foreign_key(
        "entries_template_id_fkey",
        "entries",
        "templates",
        ["template_id"],
        ["id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
        ondelete="RESTRICT",
    )
    op.create_index("ix_entries_template_id", "entries", ["template_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить привязку записей к шаблонам и сами шаблоны
    """
    op.drop_index("ix_entries_template_id", "entries", schema=SCHEMA)
    op.drop_constraint("entries_template_id_fkey", "entries", schema=SCHEMA, type_="foreignkey")
    op.drop_column("entries", "values", schema=SCHEMA)
    op.drop_column("entries", "template_id", schema=SCHEMA)
    op.drop_index("ux_templates_name", "templates", schema=SCHEMA)
    op.drop_table("templates", schema=SCHEMA)
