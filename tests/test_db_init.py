"""
Преднастройка PostgreSQL: пароли сервисов из тома секретов и создание ролей и схем
"""

from os import environ
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql

from services.db_init.__main__ import connect, main
from services.db_init.config import (
    SECRETS_DIR_VARIABLE,
    AdminSettings,
    ConfigError,
    ServiceAccount,
    load_accounts,
)
from services.db_init.provisioner import DatabaseProvisioner, Outcome

DATABASE = "conductor"
ADMIN_ENV = {"POSTGRES_DB": DATABASE, "POSTGRES_USER": "admin", "POSTGRES_PASSWORD": "secret"}


def write_secret(directory: Path, name: str, value: str) -> Path:
    """
    Записать файл секрета, как его создаёт secrets-init
    """
    path = directory / name
    path.write_text(value, "utf-8")
    return path


def test_load_accounts_reads_service_passwords_from_secret_files(tmp_path):
    """
    Роль и схема берутся из имени файла, остальные файлы каталога пропускаются
    """
    write_secret(tmp_path, "wishlist_db_password", "secret\n")
    write_secret(tmp_path, "task_manager_db_password", "other")
    write_secret(tmp_path, "credentials_keys", "k1:key")

    accounts = load_accounts(tmp_path)

    assert [(a.service, a.role, a.schema, a.password) for a in accounts] == [
        ("task_manager", "task_manager", "task_manager", "other"),
        ("wishlist", "wishlist", "wishlist", "secret"),
    ]


def test_password_is_hidden_from_repr():
    """
    Пароль не попадает в журнал через repr
    """
    account = ServiceAccount(service="diary", role="diary", password="top-secret")

    assert "top-secret" not in repr(account)


def test_load_accounts_rejects_empty_service_password(tmp_path):
    """
    Пустой файл пароля останавливает преднастройку и называет файл
    """
    write_secret(tmp_path, "diary_db_password", " ")

    with pytest.raises(ConfigError, match="diary_db_password"):
        load_accounts(tmp_path)


def test_load_accounts_requires_service_passwords(tmp_path):
    """
    Пустой каталог означает, что том секретов не смонтирован
    """
    with pytest.raises(ConfigError, match="_db_password"):
        load_accounts(tmp_path)


def test_admin_password_is_read_from_file(tmp_path):
    """
    Пароль администратора берётся из POSTGRES_PASSWORD_FILE, если переменная пуста
    """
    path = write_secret(tmp_path, "postgres_password", "from-file\n")
    env = {**ADMIN_ENV, "POSTGRES_PASSWORD": "", "POSTGRES_PASSWORD_FILE": str(path)}

    assert AdminSettings.from_env(env).password == "from-file"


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
    for name, value in ADMIN_ENV.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv(SECRETS_DIR_VARIABLE, str(tmp_path))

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
    Существующая роль не меняется, даже если в окружении другой пароль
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
