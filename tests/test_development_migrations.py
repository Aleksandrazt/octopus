"""
Проверки SQL миграций Development без подключения к базе
"""

from io import StringIO
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config

CONFIG_PATH = Path(__file__).resolve().parents[1] / "services/development/alembic.ini"


@pytest.mark.parametrize(
    ("operation", "revision", "expected"),
    [
        (command.upgrade, "head", "CREATE TABLE development.projects"),
        (command.upgrade, "head", "CREATE TABLE development.project_bitrix_groups"),
        (command.upgrade, "head", "CREATE TABLE development.task_marks"),
        (command.upgrade, "head", "CREATE TABLE development.task_days"),
        (
            command.downgrade,
            "0004_task_days:0003_task_marks",
            "DROP TABLE development.task_days",
        ),
        (command.downgrade, "0001_create_projects:base", "DROP TABLE development.projects"),
        (
            command.downgrade,
            "0002_project_bitrix_groups:0001_create_projects",
            "DROP TABLE development.project_bitrix_groups",
        ),
        (
            command.downgrade,
            "0003_task_marks:0002_project_bitrix_groups",
            "DROP TABLE development.task_marks",
        ),
    ],
)
def test_migration_sql(monkeypatch, operation, revision, expected):
    """
    Сгенерировать SQL прямой и обратной миграции
    """
    for name, value in {
        "DB_HOST": "postgres",
        "DB_PORT": "5432",
        "DB_NAME": "octopus_test",
        "DB_USER": "development",
        "DB_PASSWORD": "test",
    }.items():
        monkeypatch.setenv(name, value)
    buffer = StringIO()
    config = Config(output_buffer=buffer)
    config.set_main_option("script_location", str(CONFIG_PATH.parent / "migrations"))
    operation(config, revision, sql=True)
    assert expected in buffer.getvalue()
