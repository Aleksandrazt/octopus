"""
Проверки SQL миграций сервисов с базой без подключения к ней
"""

from io import StringIO
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config

ROOT = Path(__file__).resolve().parents[1]

MIGRATIONS = [
    (
        "wishlist",
        "0001_create_wishlist_items",
        "wishlist.items",
        ["DROP TYPE wishlist.wish_status"],
    ),
    (
        "notes",
        "0001_create_notes",
        "notes.steps",
        ["DROP TYPE notes.note_kind", "DROP TYPE notes.goal_status"],
    ),
    ("diary", "0001_create_diary", "diary.photos", []),
    (
        "museum",
        "0001_create_museum",
        "museum.hall_works",
        ["DROP TYPE museum.work_kind"],
    ),
    ("moodboards", "0001_create_moodboards", "moodboards.boards", []),
    (
        "care",
        "0001_create_care",
        "care.recipes",
        ["DROP TYPE care.medicine_kind", "DROP TYPE care.care_period"],
    ),
    ("care", "0003_prescriptions", "care.prescription_images", []),
    (
        "tracker",
        "0005_item_quotes",
        "tracker.quotes",
        ["DROP TYPE tracker.title_kind"],
    ),
    ("tracker", "0010_item_notes", "tracker.notes", []),
    (
        "credentials",
        "0001_create_secrets",
        "credentials.secrets",
        ["DROP TYPE credentials.secret_kind"],
    ),
    (
        "publications",
        "0002_drafts_without_telegram",
        "publications.reviews",
        ["DROP TYPE publications.version_source", "DROP TYPE publications.review_mode"],
    ),
    (
        "planner",
        "0003_calendar_days",
        "planner.items",
        ["DROP TYPE planner.plan_source", "DROP TYPE planner.routine_frequency"],
    ),
    (
        "roadmap",
        "0002_tasks_by_area",
        "roadmap.tasks",
        ["DROP TYPE roadmap.item_priority", "DROP TYPE roadmap.item_status"],
    ),
    ("achievements", "0001_create_achievements", "achievements.achievements", []),
]


@pytest.fixture
def offline_env(monkeypatch):
    """
    Задать параметры подключения для генерации SQL
    """
    for name, value in {
        "DB_HOST": "postgres",
        "DB_PORT": "5432",
        "DB_NAME": "octopus_test",
        "DB_USER": "service",
        "DB_PASSWORD": "test",
    }.items():
        monkeypatch.setenv(name, value)


def migration_sql(service: str, revision: str, operation) -> str:
    """
    Сгенерировать SQL миграции сервиса
    """
    buffer = StringIO()
    config = Config(output_buffer=buffer)
    config.set_main_option("script_location", str(ROOT / f"services/{service}/migrations"))
    operation(config, revision, sql=True)
    return buffer.getvalue()


@pytest.mark.parametrize(("service", "revision", "table", "dropped_types"), MIGRATIONS)
def test_migration_sql(offline_env, service, revision, table, dropped_types):
    """
    Создать и удалить таблицы в схеме сервиса и ведущий журнал Alembic в ней же
    """
    upgrade = migration_sql(service, "head", command.upgrade)
    assert f"CREATE TABLE {table}" in upgrade
    assert f"CREATE TABLE {service}.alembic_version" in upgrade
    downgrade = migration_sql(service, f"{revision}:base", command.downgrade)
    assert f"DROP TABLE {table}" in downgrade
    for statement in dropped_types:
        assert statement in downgrade
