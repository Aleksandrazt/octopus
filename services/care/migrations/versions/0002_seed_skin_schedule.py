"""
Заполнить расписание ухода за кожей и средства, с которых раздел начинался

Записи получают постоянные UUID: перенос данных с другого стенда сопоставит их
по идентификатору и не задвоит шаги. Если расписание уже заполнено, миграция его
не трогает.
"""

from typing import Final
from uuid import NAMESPACE_URL, UUID, uuid5

from alembic import op

revision = "0002_seed_skin_schedule"
down_revision = "0001_create_care"
branch_labels = None
depends_on = None

SCHEMA: Final = "care"
SEED_NAMESPACE: Final = uuid5(NAMESPACE_URL, "octopus:care:seed")

MORNING: Final = ("Bioderma", "тоник", "дневной Synergetic", "Nivea SPF 30")
EVENING: Final = ("Bioderma", "тоник", "ночной Synergetic")
RETINOL_EVENING: Final = (
    "Bioderma",
    "тоник",
    "дать коже высохнуть",
    "*ретинол KatieMur",
    "ночной Synergetic",
)
GRACEFACE_MORNING: Final = (
    "Bioderma",
    "тоник",
    "*Graceface",
    "дневной Synergetic",
    "Nivea SPF 30",
)
PATCHES_MORNING: Final = (
    "Bioderma",
    "*патчи Red Wine Please!, затем снять",
    "тоник",
    "дневной Synergetic",
    "Nivea SPF 30",
)
# День недели ISO → утренний и вечерний уход; «*» в начале выделяет особое средство дня
WEEK: Final = {
    1: (MORNING, EVENING),
    2: (MORNING, RETINOL_EVENING),
    3: (PATCHES_MORNING, EVENING),
    4: (GRACEFACE_MORNING, EVENING),
    5: (MORNING, RETINOL_EVENING),
    6: (GRACEFACE_MORNING, EVENING),
    7: (MORNING, EVENING),
}
ACCENT: Final = "*"
PERIODS: Final = ("morning", "evening")
PRODUCTS: Final = (
    ("Bioderma", "очищение", None),
    ("Тоник", "тонизирование", None),
    ("Synergetic дневной", "дневной крем", None),
    ("Synergetic ночной", "ночной крем", None),
    ("Nivea SPF 30", "защита от солнца", None),
    ("Ретинол KatieMur", "ретинол", "На старте только по пятницам: 27 ноября и 4 декабря"),
    ("Патчи Red Wine Please!", "патчи", None),
    ("Graceface", None, None),
)


def literal(value: object) -> str:
    """
    Значение начального заполнения в тексте SQL: строки в кавычках, NULL и логические
    """
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def insert_if_empty(table: str, columns: dict[str, str], rows: list[tuple]) -> str:
    """
    Вставка строк в пустую таблицу; если в ней уже есть записи, ничего не меняется

    columns сопоставляет колонку с приведением типа значения, например «id» → «uuid».
    """
    names = ", ".join(columns)
    selected = ", ".join(f"seed.{name}::{cast}" for name, cast in columns.items())
    values = ",\n".join("(" + ", ".join(literal(value) for value in row) + ")" for row in rows)
    return (
        f"INSERT INTO {SCHEMA}.{table} ({names})\n"
        f"SELECT {selected}\nFROM (VALUES\n{values}\n) AS seed({names})\n"
        f"WHERE NOT EXISTS (SELECT 1 FROM {SCHEMA}.{table})"
    )


def seed_id(key: str) -> UUID:
    """
    Постоянный UUID записи начального заполнения
    """
    return uuid5(SEED_NAMESPACE, key)


def step_rows() -> list[tuple]:
    """
    Шаги недели по дням, времени ухода и порядку
    """
    return [
        (
            seed_id(f"step:{weekday}:{period}:{position}"),
            weekday,
            period,
            position,
            title.removeprefix(ACCENT),
            title.startswith(ACCENT),
        )
        for weekday, periods in WEEK.items()
        for period, titles in zip(PERIODS, periods, strict=True)
        for position, title in enumerate(titles)
    ]


def product_rows() -> list[tuple]:
    """
    Средства ухода с назначением и заметкой
    """
    return [
        (seed_id(f"product:{title}"), title, purpose, notes) for title, purpose, notes in PRODUCTS
    ]


def upgrade() -> None:
    """
    Записать расписание и средства, если раздел ещё пуст
    """
    op.execute(
        insert_if_empty(
            "skin_steps",
            {
                "id": "uuid",
                "weekday": "smallint",
                "period": f"{SCHEMA}.care_period",
                "position": "integer",
                "title": "varchar",
                "accent": "boolean",
            },
            step_rows(),
        )
    )
    op.execute(
        insert_if_empty(
            "skin_products",
            {"id": "uuid", "title": "varchar", "purpose": "varchar", "notes": "text"},
            product_rows(),
        )
    )


def downgrade() -> None:
    """
    Удалить записи начального заполнения; добавленные позже остаются
    """
    for table, rows in (("skin_steps", step_rows()), ("skin_products", product_rows())):
        ids = ", ".join(literal(row[0]) for row in rows)
        op.execute(f"DELETE FROM {SCHEMA}.{table} WHERE id IN ({ids})")
