"""
Создание секретов стенда при первом запуске и чтение их сервисами
"""

import stat
from base64 import urlsafe_b64decode
from pathlib import Path

import pytest

from services.common.config import secret_setting
from services.common.db.admin import password_file
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import SecretCipher
from services.secrets_init.__main__ import (
    DIRECTORY_VARIABLE,
    SERVICES_VARIABLE,
    exporter_writable,
    main,
)
from services.secrets_init.specs import database_services, master_key, secret_specs
from services.secrets_init.store import Outcome, SecretStore

STAND_SERVICES = (
    "care",
    "credentials",
    "development",
    "diary",
    "execution-worker",
    "gateway",
    "moodboards",
    "museum",
    "notes",
    "planner",
    "postgres",
    "publications",
    "redis",
    "roadmap",
    "task-manager",
    "telegram",
    "telegram-watch",
    "tracker",
    "wishlist",
    "workflow",
)


def run(monkeypatch, directory, *, services=STAND_SERVICES, **env: str) -> int:
    """
    Запустить secrets-init над каталогом с заданным окружением

    Тома сервисов лежат рядом с каталогом секретов в services/<сервис>.
    """
    volumes = directory.parent / f"{directory.name}-services"
    for service in services:
        (volumes / service).mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv(DIRECTORY_VARIABLE, str(directory))
    monkeypatch.setenv(SERVICES_VARIABLE, str(volumes))
    for spec in secret_specs(STAND_SERVICES):
        monkeypatch.delenv(spec.seed_variable, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    return main()


def test_first_run_creates_every_secret(tmp_path, monkeypatch):
    """
    Первый запуск создаёт пароли, мастер-ключ и токены, понятные сервисам
    """
    assert run(monkeypatch, tmp_path) == 0

    for service in database_services(STAND_SERVICES):
        assert len((tmp_path / f"{service}_db_password").read_text()) >= 32
    assert (tmp_path / "postgres_password").stat().st_mode & stat.S_IROTH
    cipher = SecretCipher.from_setting((tmp_path / "credentials_keys").read_text())
    assert cipher.active_key_id == "k1"
    access = ServiceAccess.from_setting((tmp_path / "credentials_service_tokens").read_text())
    token = (tmp_path / "planner_credentials_token").read_text()
    assert access.identify(token) == "planner"
    # Publications больше не читает Credentials: токена у него нет
    assert not (tmp_path / "publications_credentials_token").exists()
    assert not list(tmp_path.glob(".*.tmp"))


def test_rerun_keeps_existing_values(tmp_path, monkeypatch):
    """
    Повторный запуск не меняет созданные секреты, даже если окружение изменилось
    """
    run(monkeypatch, tmp_path)
    before = {path.name: path.read_text() for path in tmp_path.iterdir()}

    assert run(monkeypatch, tmp_path, POSTGRES_PASSWORD="changed") == 0

    assert {path.name: path.read_text() for path in tmp_path.iterdir()} == before


def test_seed_from_environment_only_for_missing_files(tmp_path, monkeypatch):
    """
    Значение из окружения используется, пока файла секрета нет
    """
    store = SecretStore(tmp_path)
    spec = next(
        spec for spec in secret_specs(STAND_SERVICES) if spec.file == "development_db_password"
    )

    assert store.ensure(spec, {"DEVELOPMENT_DB_PASSWORD": " own "}) == Outcome.SEEDED
    assert store.ensure(spec, {"DEVELOPMENT_DB_PASSWORD": "other"}) == Outcome.KEPT
    assert store.read(spec.file) == "own"


def test_each_service_gets_only_its_secrets(tmp_path, monkeypatch):
    """
    Сервис получает пароль своей роли и свои токены, но не чужие пароли и не мастер-ключ
    """
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    services = tmp_path / "secrets-services"
    (services / "publications").mkdir(parents=True)
    (services / "publications" / "diary_db_password").write_text("чужой")

    assert run(monkeypatch, secrets) == 0

    def files(service: str) -> set[str]:
        return {path.name for path in (services / service).iterdir()}

    assert files("publications") == {"publications_db_password"}
    assert files("credentials") == {
        "credentials_db_password",
        "credentials_keys",
        "credentials_service_tokens",
    }
    assert files("diary") == {"diary_db_password"}
    assert files("telegram") == {"telegram_credentials_token", "watch_link_key"}
    assert files("telegram-watch") == {"watch_link_key"}
    assert files("postgres") == {"postgres_password"}
    assert not any(
        (services / service / "postgres_password").exists()
        for service in STAND_SERVICES
        if service != "postgres"
    )
    assert (services / "credentials" / "credentials_keys").read_text() == (
        secrets / "credentials_keys"
    ).read_text()


def test_stand_without_service_volume_starts(tmp_path, monkeypatch):
    """
    Сервис, убранный из стенда вместе с томом, не мешает разложить секреты остальным
    """
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    installed = tuple(service for service in STAND_SERVICES if service != "museum")

    assert run(monkeypatch, secrets, services=installed) == 0

    assert not (secrets / "museum_db_password").exists()
    assert not (tmp_path / "secrets-services" / "museum").exists()
    assert (tmp_path / "secrets-services" / "diary" / "diary_db_password").is_file()


def test_new_service_volume_gets_database_password(tmp_path, monkeypatch):
    """
    Том нового сервиса с базой достаточно смонтировать: пароль роли создаётся без правки кода
    """
    secrets = tmp_path / "secrets"
    secrets.mkdir()

    assert run(monkeypatch, secrets, services=(*STAND_SERVICES, "garden")) == 0

    garden = tmp_path / "secrets-services" / "garden"
    assert {path.name for path in garden.iterdir()} == {"garden_db_password"}
    assert (secrets / "garden_db_password").read_text() == (
        garden / "garden_db_password"
    ).read_text()


def test_missing_services_directory_is_not_fatal(tmp_path, monkeypatch):
    """
    Без каталога томов сервисов secrets-init создаёт общие секреты и завершается успешно
    """
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    monkeypatch.setenv(SERVICES_VARIABLE, str(tmp_path / "absent"))
    monkeypatch.setenv(DIRECTORY_VARIABLE, str(secrets))

    assert main() == 0
    assert (secrets / "postgres_password").is_file()
    assert not list(secrets.glob("*_db_password"))


def test_missing_directory_fails(tmp_path, monkeypatch):
    """
    Без смонтированного тома secrets-init завершается ошибкой
    """
    assert run(monkeypatch, tmp_path / "absent") == 1


def test_master_key_is_aes_256():
    """
    Мастер-ключ имеет формат CREDENTIALS_KEYS и длину 32 байта
    """
    key_id, _, value = master_key().partition(":")
    assert key_id == "k1" and len(urlsafe_b64decode(value)) == 32


@pytest.mark.parametrize(
    ("env", "expected"),
    [
        ({"TOKEN": "direct", "TOKEN_FILE": "missing"}, "direct"),
        ({"TOKEN": ""}, ""),
        ({}, ""),
    ],
)
def test_secret_setting_prefers_variable(env, expected):
    """
    Непустая переменная важнее файла, без обоих значение пустое
    """
    assert secret_setting("TOKEN", env) == expected


def test_secret_setting_reads_file(tmp_path):
    """
    Пустая переменная заменяется содержимым файла без перевода строки
    """
    path = tmp_path / "token"
    path.write_text("from-file\n")

    assert secret_setting("TOKEN", {"TOKEN": "", "TOKEN_FILE": str(path)}) == "from-file"


def test_execution_worker_gets_only_its_credentials_token(tmp_path, monkeypatch):
    """
    Worker получает в свой том токен Credentials и свой токен задач, Credentials знает
    токен Worker
    """
    assert run(monkeypatch, tmp_path, EXECUTION_WORKER_CREDENTIALS_TOKEN="worker-seed") == 0

    services = tmp_path.parent / f"{tmp_path.name}-services"
    worker_files = sorted(path.name for path in (services / "execution-worker").iterdir())
    assert worker_files == ["execution-worker_credentials_token", "worker_token"]
    access = ServiceAccess.from_setting((tmp_path / "credentials_service_tokens").read_text())
    assert access.identify("worker-seed") == "execution-worker"


def service_volumes(directory: Path) -> Path:
    """
    Каталог томов сервисов, который создаёт run рядом с каталогом секретов
    """
    return directory.parent / f"{directory.name}-services"


def test_infrastructure_volumes_get_no_database_roles(tmp_path, monkeypatch):
    """
    Тома Gateway, PostgreSQL, Redis и Task Manager не создают ролей в базе
    """
    assert run(monkeypatch, tmp_path) == 0

    infrastructure = ("gateway", "postgres", "redis", "task-manager")

    assert not set(infrastructure) & set(database_services(STAND_SERVICES))
    assert not any((tmp_path / password_file(service)).exists() for service in infrastructure)


def test_redis_password_reaches_broker_and_its_clients(tmp_path, monkeypatch):
    """
    Пароль Redis одинаков у брокера, Task Manager и Workflow и больше никому не выдаётся
    """
    assert run(monkeypatch, tmp_path, REDIS_PASSWORD="seeded-redis") == 0

    volumes = service_volumes(tmp_path)
    owners = {
        service for service in STAND_SERVICES if (volumes / service / "redis_password").exists()
    }
    assert owners == {"redis", "task-manager", "workflow"}
    assert {(volumes / service / "redis_password").read_text() for service in owners} == {
        "seeded-redis"
    }
    assert {path.name for path in (volumes / "redis").iterdir()} == {"redis_password"}


def test_worker_token_is_shared_by_task_manager_and_worker(tmp_path, monkeypatch):
    """
    Токен Worker получают только Task Manager и Execution Worker, значения совпадают
    """
    assert run(monkeypatch, tmp_path) == 0

    volumes = service_volumes(tmp_path)
    owners = {
        service for service in STAND_SERVICES if (volumes / service / "worker_token").exists()
    }
    assert owners == {"execution-worker", "task-manager"}
    assert (volumes / "task-manager" / "worker_token").read_text() == (
        volumes / "execution-worker" / "worker_token"
    ).read_text()
    assert {path.name for path in (volumes / "task-manager").iterdir()} == {
        "redis_password",
        "worker_token",
    }


def test_gateway_gets_own_credentials_token(tmp_path, monkeypatch):
    """
    Gateway получает только свой токен Credentials, и Credentials узнаёт его по токену
    """
    assert run(monkeypatch, tmp_path, GATEWAY_CREDENTIALS_TOKEN="gateway-seed") == 0

    volumes = service_volumes(tmp_path)
    assert {path.name for path in (volumes / "gateway").iterdir()} == {"gateway_credentials_token"}
    access = ServiceAccess.from_setting((tmp_path / "credentials_service_tokens").read_text())
    assert access.identify("gateway-seed") == "gateway"


def test_exporter_writes_only_shared_and_credentials_secrets(tmp_path):
    """
    Exporter без root получает запись в общий том секретов и в копию Credentials
    """
    volumes = tmp_path / "services"

    assert exporter_writable(tmp_path, volumes, ["credentials", "diary"]) == [
        tmp_path,
        volumes / "credentials",
    ]
    assert exporter_writable(tmp_path, volumes, ["diary"]) == [tmp_path]
