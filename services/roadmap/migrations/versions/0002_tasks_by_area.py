"""
Заменить части, разделы и карту этапов плоским списком планов и багов по сервисам

Пункты переезжают с теми же id, чтобы ссылки дел плана дня на них остались живыми.
Сервис пункта угадывается по названию раздела, остальное попадает в «Общее» с названием
раздела перед текстом. Сделанные и отменённые пункты становятся сделанными; порядок в
сервисе: несделанные выше, внутри — по прежнему приоритету и месту в документе.
"""

import importlib.util
from pathlib import Path
from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0002_tasks_by_area"
down_revision = "0001_create_roadmap"
branch_labels = None
depends_on = None

SCHEMA: Final = "roadmap"
GENERAL: Final = "general"
# Слово в названии раздела и сервис; первое совпадение выигрывает
AREA_KEYWORDS: Final = (
    ("telegram", "telegram"),
    ("дневник", "diary"),
    ("трекер", "tracker"),
    ("фильм", "tracker"),
    ("покуп", "wishlist"),
    ("учётн", "credentials"),
    ("учетн", "credentials"),
    ("план дня", "planner"),
    ("на день", "planner"),
    ("публикац", "publications"),
    ("экспорт", "exporter"),
    ("перенос данных", "exporter"),
    ("development", "development"),
    ("разработ", "development"),
    ("репозитор", "development"),
    ("здоров", "care"),
    ("музей", "museum"),
    ("заметк", "notes"),
    ("скриншот", "media"),
    ("фото", "media"),
    ("мониторинг", "center"),
    ("логирован", "center"),
)
# Названия сервисов на момент миграции: из них при откате собираются разделы
AREA_TITLES: Final = {
    "general": "Общее",
    "center": "Командный центр",
    "development": "Разработка",
    "planner": "План дня",
    "notes": "Заметки",
    "publications": "Публикации",
    "diary": "Дневник",
    "museum": "Личный музей",
    "care": "Здоровье и уход",
    "media": "Фото и видео",
    "tracker": "Трекер",
    "wishlist": "Покупки",
    "credentials": "Учётные данные",
    "telegram": "Telegram",
    "exporter": "Перенос данных",
}
RESTORED_PART: Final = "Планы"


def area_case() -> str:
    """
    Выражение SQL: сервис по названию раздела s.title
    """
    branches = " ".join(
        f"WHEN lower(s.title) LIKE '%{word}%' THEN '{area}'" for word, area in AREA_KEYWORDS
    )
    return f"CASE {branches} ELSE '{GENERAL}' END"


def create_tasks() -> None:
    """
    Создать таблицу планов и багов
    """
    op.create_table(
        "tasks",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("area", sa.String(32), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("done", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(text)) > 0", name="ck_tasks_text_not_blank"),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_tasks_kind_area_position", "tasks", ["kind", "area", "position"], schema=SCHEMA
    )


def upgrade() -> None:
    """
    Создать таблицу записей, перенести в неё пункты и удалить старые таблицы
    """
    create_tasks()
    op.execute(
        f"""
        INSERT INTO {SCHEMA}.tasks (id, kind, area, text, done, position, created_at, updated_at)
        SELECT
            i.id,
            'plan',
            m.area,
            CASE WHEN m.area = '{GENERAL}' AND s.title <> p.title
                THEN s.title || ': ' || i.text ELSE i.text END,
            i.status IN ('done', 'cancelled'),
            row_number() OVER (
                PARTITION BY m.area
                ORDER BY
                    i.status IN ('done', 'cancelled'),
                    CASE i.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1
                        WHEN 'low' THEN 2 ELSE 3 END,
                    p.position, s.position, i.position, i.created_at
            ) - 1,
            i.created_at,
            i.updated_at
        FROM {SCHEMA}.items i
        JOIN {SCHEMA}.sections s ON s.id = i.section_id
        JOIN {SCHEMA}.parts p ON p.id = s.part_id
        CROSS JOIN LATERAL (SELECT {area_case()} AS area) m
        """
    )
    op.drop_table("stages", schema=SCHEMA)
    op.drop_table("items", schema=SCHEMA)
    op.drop_table("sections", schema=SCHEMA)
    op.drop_table("parts", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.item_priority")
    op.execute(f"DROP TYPE {SCHEMA}.item_status")


def first_migration():
    """
    Модуль первой миграции: откат пересоздаёт её таблицы тем же кодом
    """
    path = Path(__file__).with_name("0001_create_roadmap.py")
    spec = importlib.util.spec_from_file_location("roadmap_0001", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def downgrade() -> None:
    """
    Вернуть части и разделы: одна часть «Планы» с разделом на сервис; баги не возвращаются
    """
    first_migration().upgrade()
    op.execute(f"INSERT INTO {SCHEMA}.parts (title) VALUES ('{RESTORED_PART}')")
    titles = " ".join(f"WHEN '{area}' THEN '{title}'" for area, title in AREA_TITLES.items())
    op.execute(
        f"""
        INSERT INTO {SCHEMA}.sections (part_id, title, position)
        SELECT p.id, CASE a.area {titles} ELSE a.area END, a.place
        FROM {SCHEMA}.parts p,
            (SELECT area, (row_number() OVER (ORDER BY area)) - 1 AS place
             FROM (SELECT DISTINCT area FROM {SCHEMA}.tasks WHERE kind = 'plan') d) a
        """
    )
    op.execute(
        f"""
        INSERT INTO {SCHEMA}.items (id, section_id, text, status, position, created_at, updated_at)
        SELECT t.id, s.id, t.text,
            CASE WHEN t.done THEN 'done' ELSE 'planned' END::{SCHEMA}.item_status,
            t.position, t.created_at, t.updated_at
        FROM {SCHEMA}.tasks t
        JOIN {SCHEMA}.sections s ON s.title = CASE t.area {titles} ELSE t.area END
        WHERE t.kind = 'plan'
        """
    )
    op.drop_table("tasks", schema=SCHEMA)
