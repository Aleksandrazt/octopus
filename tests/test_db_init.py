"""
Преднастройка PostgreSQL: чтение .env сервисов и создание ролей и схем
"""

from os import environ
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql

from services.db_init.__main__ import connect, main
from services.db_init.config import (
    ENV_DIR_VARIABLE,
    AdminSettings,
    ConfigError,
    ServiceAccount,
    load_accounts,
)
from services.db_init.provisioner import DatabaseProvisioner, Outcome

DATABASE = "conductor"


def write_env(directory: Path, service: str, **values: str) -> Path:
    """
    Записать .env сервиса в каталог, как его монтирует Compose
    """
    path = directory / f"{service}.env"
    path.write_text("".join(f"{key}={value}\n" for key, value in values.items()), "utf-8")
    return path


def service_env(user: str, password: str = "secret", database: str = DATABASE) -> dict[str, str]:
    """
    Переменные подключения сервиса к базе
    """
    return {
        "DB_HOST": "postgres",
        "DB_NAME": database,
        "DB_USER": user,
        "DB_PASSWORD": password,
    }


def test_load_accounts_reads_role_and_schema_from_each_service(tmp_path):
    """
    Роль берётся из DB_USER, схема — из имени файла сервиса
    """
    write_env(tmp_path, "wishlist", **service_env("wishlist"))
    write_env(tmp_path, "development", **service_env("dev_role", password='"quoted value"'))

    accounts = load_accounts(tmp_path, DATABASE)

    assert [(a.service, a.role, a.schema, a.password) for a in accounts] == [
        ("development", "dev_role", "development", "quoted value"),
        ("wishlist", "wishlist", "wishlist", "secret"),
    ]


def test_password_is_hidden_from_repr():
    """
    Пароль не попадает в журнал через repr
    """
    account = ServiceAccount(service="diary", role="diary", password="top-secret")

    assert "top-secret" not in repr(account)


@pytest.mark.parametrize(
    ("values", "message"),
    [
        ({**service_env("diary"), "DB_PASSWORD": ""}, "DB_PASSWORD"),
        ({**service_env("diary"), "DB_USER": ""}, "DB_USER"),
        (service_env("diary", database="other"), "DB_NAME=other"),
    ],
)
def test_load_accounts_rejects_incomplete_service_env(tmp_path, values, message):
    """
    Пустой пароль, нет роли или чужая база останавливают преднастройку до подключения
    """
    write_env(tmp_path, "diary", **values)

    with pytest.raises(ConfigError, match=message):
        load_accounts(tmp_path, DATABASE)


def test_load_accounts_requires_service_files(tmp_path):
    """
    Пустой каталог означает ошибку монтирования, а не отсутствие сервисов
    """
    with pytest.raises(ConfigError, match="нет файлов"):
        load_accounts(tmp_path, DATABASE)


def test_admin_settings_require_postgres_credentials():
    """
    Без пароля администратора подключение не собирается
    """
    with pytest.raises(ConfigError, match="POSTGRES_PASSWORD"):
        AdminSettings.from_env({"POSTGRES_DB": DATABASE, "POSTGRES_USER": "admin"})


def test_main_fails_before_connecting_on_bad_config(tmp_path, monkeypatch):
    """
    Ошибка настроек завершает контейнер с ненулевым кодом
    """
    admin_env = {"POSTGRES_DB": DATABASE, "POSTGRES_USER": "a", "POSTGRES_PASSWORD": "b"}
    for name, value in admin_env.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv(ENV_DIR_VARIABLE, str(tmp_path))

    assert main() == 1


@pytest.fixture
def admin() -> AdminSettings:
    """
    Подключение с правом создавать роли из DB_* тестового окружения
    """
    if environ.get("CONDUCTOR_TEST_POSTGRES") != "1":
        pytest.skip("Для теста PostgreSQL задай CONDUCTOR_TEST_POSTGRES=1 и DB_*")
    return AdminSettings(
        host=environ["DB_HOST"],
        port=int(environ.get("DB_PORT", "5432")),
        database=environ["DB_NAME"],
        user=environ["DB_USER"],
        password=environ["DB_PASSWORD"],
    )


@pytest.fixture
def account(admin):
    """
    Учётная запись с уникальными именами и удалением после теста
    """
    name = f"db_init_test_{uuid4().hex[:12]}"
    account = ServiceAccount(service=name, role=name, password="initial-password")
    yield account
    with connect(admin) as connection:
        connection.execute(
            sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE").format(sql.Identifier(account.schema))
        )
        connection.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(account.role)))


def test_provision_creates_missing_role_and_schema_once(admin, account):
    """
    Первый запуск создаёт роль со схемой, повторный ничего не меняет
    """
    with connect(admin) as connection:
        provisioner = DatabaseProvisioner(connection)
        first = provisioner.provision([account])
        second = provisioner.provision([account])
        owner = connection.execute(
            "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = %s",
            (account.schema,),
        ).fetchone()

    assert [(r.role_outcome, r.schema_outcome) for r in first] == [
        (Outcome.CREATED, Outcome.CREATED)
    ]
    assert [(r.role_outcome, r.schema_outcome) for r in second] == [
        (Outcome.EXISTS, Outcome.EXISTS)
    ]
    assert owner == (account.role,)
    with psycopg.connect(
        host=admin.host,
        port=admin.port,
        dbname=admin.database,
        user=account.role,
        password=account.password,
    ) as service:
        service.execute(
            sql.SQL("CREATE TABLE {}.probe (id int)").format(sql.Identifier(account.schema))
        )


def test_provision_keeps_existing_role_password(admin, account):
    """
    Существующая роль не меняется, даже если в .env другой пароль
    """
    changed = ServiceAccount(service=account.service, role=account.role, password="other")
    with connect(admin) as connection:
        DatabaseProvisioner(connection).provision([account])
        DatabaseProvisioner(connection).provision([changed])

    with psycopg.connect(
        host=admin.host,
        port=admin.port,
        dbname=admin.database,
        user=account.role,
        password=account.password,
    ):
        pass
