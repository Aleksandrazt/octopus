"""
Сверка .env проекта с шаблонами окружения
"""

import os
import shutil
import subprocess
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from services.common.queue_contract import WorkerTask
from services.execution_worker.config import WorkerConfig
from services.execution_worker.env_files import (
    EnvValueError,
    compare_env,
    parse_env,
    render_value,
    set_values,
)
from services.execution_worker.main import create_app
from tests.test_execution_worker import LocalProjects, git, submit

TEMPLATE = """\
# Адрес базы
DB_HOST=postgres
DB_PASSWORD=твой-пароль

# Токен бота
# выдаёт BotFather
export BOT_TOKEN="replace me"
OPTIONAL_URL=
"""


def test_parse_env_keeps_comments_quotes_and_last_value():
    """
    Комментарий над переменной сохраняется, кавычки и хвостовой комментарий снимаются
    """
    entries = parse_env(TEMPLATE + "DB_HOST=db # локально\nDB_HOST=final\nnot a variable\n")

    assert entries["BOT_TOKEN"].value == "replace me"
    assert entries["BOT_TOKEN"].comment == "Токен бота\nвыдаёт BotFather"
    assert entries["DB_PASSWORD"].comment == ""
    assert entries["DB_HOST"].value == "final"
    assert list(entries) == ["DB_HOST", "DB_PASSWORD", "BOT_TOKEN", "OPTIONAL_URL"]


def test_compare_env_reports_missing_empty_and_extra_keys():
    """
    Пустой ключ считается незаполненным, только если шаблон предлагает значение
    """
    env = parse_env("DB_HOST=localhost\nDB_PASSWORD=\nOPTIONAL_URL=\nLEGACY=1\n")

    comparison = compare_env(parse_env(TEMPLATE), env)

    assert [item.key for item in comparison.missing] == ["BOT_TOKEN"]
    assert comparison.empty == ["DB_PASSWORD"]
    assert comparison.extra == ["LEGACY"]
    assert not comparison.ok
    assert comparison.snippet() == "# Токен бота\n# выдаёт BotFather\nBOT_TOKEN=replace me"


@pytest.fixture
def project(tmp_path):
    """
    Репозиторий с шаблонами в корне и в подкаталоге и игнорируемым шаблоном
    """
    if shutil.which("git") is None:
        pytest.skip("Требуется Git CLI")
    git(tmp_path, "init", "-b", "main", "--template=")
    (tmp_path / "services" / "api").mkdir(parents=True)
    (tmp_path / "node_modules" / "lib").mkdir(parents=True)
    (tmp_path / ".env.example").write_text(TEMPLATE, encoding="utf-8")
    (tmp_path / "services" / "api" / ".env.sample").write_text("PORT=8000\n", encoding="utf-8")
    (tmp_path / "node_modules" / "lib" / ".env.example").write_text("X=1\n", encoding="utf-8")
    (tmp_path / ".gitignore").write_text(".env\nnode_modules/\n", encoding="utf-8")
    git(tmp_path, "add", ".")
    git(tmp_path, "commit", "-m", "templates")
    return tmp_path


def run_check(repository: Path) -> dict:
    """
    Выполнить задачу сверки через HTTP-интерфейс Worker
    """
    client = TestClient(
        create_app(WorkerConfig(project_path="/projects/demo"), LocalProjects(repository))
    )
    response = submit(client, WorkerTask.PROJECT_ENV, {"project_id": str(uuid4())})
    assert response["status"] == "succeeded", response
    return response["result"]


def test_project_env_compares_tracked_templates_without_leaking_values(project):
    """
    Каждый шаблон сравнивается с .env рядом, значения .env в ответ не попадают
    """
    (project / ".env").write_text("DB_HOST=secret-host\nDB_PASSWORD=\nLEGACY=1\n", encoding="utf-8")

    result = run_check(project)

    root, api = result["files"]
    assert not result["ok"]
    assert (root["template"], root["env_file"], root["env_exists"]) == (
        ".env.example",
        ".env",
        True,
    )
    assert [item["key"] for item in root["missing"]] == ["BOT_TOKEN", "OPTIONAL_URL"]
    assert root["missing"][0]["comment"] == "Токен бота\nвыдаёт BotFather"
    assert (root["empty"], root["extra"]) == (["DB_PASSWORD"], ["LEGACY"])
    assert "secret-host" not in str(result)
    assert (api["template"], api["env_exists"], api["snippet"]) == (
        "services/api/.env.sample",
        False,
        "PORT=8000",
    )


def test_project_env_is_ok_when_all_variables_are_set(project):
    """
    Заполненные .env дают общий признак ok
    """
    (project / ".env").write_text(
        "DB_HOST=h\nDB_PASSWORD=p\nBOT_TOKEN=t\nOPTIONAL_URL=\n", encoding="utf-8"
    )
    (project / "services" / "api" / ".env").write_text("PORT=9000\n", encoding="utf-8")

    result = run_check(project)

    assert result["ok"]
    assert all(file["ok"] and not file["snippet"] for file in result["files"])


@pytest.mark.skipif(os.name == "nt", reason="Символические ссылки в Windows требуют прав")
def test_project_env_rejects_env_outside_repository(project, tmp_path_factory):
    """
    .env-ссылка за пределы репозитория не читается
    """
    outside = tmp_path_factory.mktemp("outside") / "secret.env"
    outside.write_text("DB_HOST=x\n", encoding="utf-8")
    (project / ".env").symlink_to(outside)

    root = run_check(project)["files"][0]

    assert not root["ok"]
    assert root["error"] == ".env указывает за пределы репозитория"


def test_project_env_without_templates(project):
    """
    Проект без шаблонов считается настроенным
    """
    subprocess.run(["git", "rm", "-q", "-r", "--cached", "."], cwd=project, check=True)

    assert run_check(project) == {"files": [], "ok": True, "truncated": False}


def test_set_values_replaces_in_place_and_appends_with_template_comment():
    """
    Существующая строка меняется на месте, новый ключ дописывается с пояснением
    """
    current = "# мой комментарий\r\nexport DB_HOST=old\r\nLEGACY=1"

    update = set_values(current, {"DB_HOST": "new", "BOT_TOKEN": "a b$c"}, parse_env(TEMPLATE))

    assert update.text == (
        "# мой комментарий\r\nexport DB_HOST=new\r\nLEGACY=1\r\n\r\n"
        "# Токен бота\r\n# выдаёт BotFather\r\nBOT_TOKEN='a b$c'\r\n"
    )
    assert (update.updated, update.added) == (["DB_HOST"], ["BOT_TOKEN"])
    assert parse_env(update.text)["BOT_TOKEN"].value == "a b$c"


@pytest.mark.parametrize("value", ["it's", "two\nlines"])
def test_render_value_rejects_ambiguous_values(value):
    """
    Значение, которое нельзя однозначно записать в одну строку, отклоняется
    """
    with pytest.raises(EnvValueError):
        render_value(value)


def set_env(repository: Path, payload: dict, *, allow_write: bool = True) -> dict:
    """
    Выполнить задачу записи .env через HTTP-интерфейс Worker
    """
    config = WorkerConfig(project_path="/projects/demo", allow_write=allow_write)
    client = TestClient(create_app(config, LocalProjects(repository)))
    return submit(
        client,
        WorkerTask.PROJECT_ENV_SET,
        {"project_id": str(uuid4()), "confirmed": True, **payload},
    )


def test_project_env_set_fills_missing_values_and_returns_new_comparison(project):
    """
    После записи сверка показывает, что в .env остались только пустые необязательные ключи
    """
    (project / ".env").write_text("DB_HOST=h\nDB_PASSWORD=\n", encoding="utf-8")
    values = {"DB_PASSWORD": "s3cret", "BOT_TOKEN": "123:abc", "OPTIONAL_URL": ""}

    response = set_env(project, {"template": ".env.example", "values": values})

    result = response["result"]
    assert response["status"] == "succeeded", response
    assert result["ok"]
    assert (result["updated"], result["added"]) == (["DB_PASSWORD"], ["BOT_TOKEN", "OPTIONAL_URL"])
    entries = parse_env((project / ".env").read_text(encoding="utf-8"))
    assert {key: entry.value for key, entry in entries.items()} == {"DB_HOST": "h", **values}


def test_project_env_set_creates_env_next_to_template(project):
    """
    Если .env ещё нет, он создаётся рядом с шаблоном только с владельцем в правах
    """
    response = set_env(
        project, {"template": "services/api/.env.sample", "values": {"PORT": "9000"}}
    )

    env = project / "services" / "api" / ".env"
    assert response["result"]["ok"]
    assert env.read_text(encoding="utf-8") == "PORT=9000\n"
    if os.name != "nt":
        assert env.stat().st_mode & 0o777 == 0o600


@pytest.mark.parametrize(
    ("payload", "error"),
    [
        ({"template": "node_modules/lib/.env.example", "values": {"X": "1"}}, "template"),
        ({"template": "../.env.example", "values": {"X": "1"}}, "template"),
        ({"template": ".env.example", "values": {"TYPO": "1"}}, "нет в шаблоне: TYPO"),
        ({"template": ".env.example", "values": {"DB_HOST": 1}}, "строками: DB_HOST"),
        ({"template": ".env.example", "values": {}}, "values"),
        ({"template": ".env.example", "values": {"DB_HOST": "it's"}}, "одинарной кавычкой"),
    ],
)
def test_project_env_set_rejects_invalid_requests(project, payload, error):
    """
    Писать можно только переменные шаблона в .env рядом с отслеживаемым шаблоном
    """
    response = set_env(project, payload)

    assert response["status"] == "failed"
    assert error in response["error"]
    assert not (project / ".env").exists()


def test_project_env_set_requires_write_permission(project):
    """
    Без GIT_ALLOW_WRITE файл не меняется
    """
    response = set_env(
        project, {"template": ".env.example", "values": {"DB_HOST": "h"}}, allow_write=False
    )

    assert response["status"] == "failed"
    assert not (project / ".env").exists()
