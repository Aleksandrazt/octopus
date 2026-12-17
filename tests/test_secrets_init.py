"""
Создание секретов стенда при первом запуске и чтение их сервисами
"""

import stat
from base64 import urlsafe_b64decode

import pytest

from services.common.config import secret_setting
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import SecretCipher
from services.secrets_init.__main__ import DIRECTORY_VARIABLE, SERVICES_VARIABLE, main
from services.secrets_init.specs import (
    DATABASE_SERVICES,
    master_key,
    secret_specs,
    service_files,
)
from services.secrets_init.store import Outcome, SecretStore


def run(monkeypatch, directory, **env: str) -> int:
    """
    Запустить secrets-init над каталогом с заданным окружением

    Тома сервисов лежат рядом с каталогом секретов в services/<сервис>.
    """
    services = directory.parent / f"{directory.name}-services"
    for service in service_files():
        (services / service).mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv(DIRECTORY_VARIABLE, str(directory))
    monkeypatch.setenv(SERVICES_VARIABLE, str(services))
    for spec in secret_specs():
        monkeypatch.delenv(spec.seed_variable, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    return main()


def test_first_run_creates_every_secret(tmp_path, monkeypatch):
    """
    Первый запуск создаёт пароли, мастер-ключ и токены, понятные сервисам
    """
    assert run(monkeypatch, tmp_path) == 0

    for service in DATABASE_SERVICES:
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
    spec = next(spec for spec in secret_specs() if spec.file == "development_db_password")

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
    assert not any(
        (services / service / "postgres_password").exists() for service in service_files()
    )
    assert (services / "credentials" / "credentials_keys").read_text() == (
        secrets / "credentials_keys"
    ).read_text()


def test_missing_service_volume_fails(tmp_path, monkeypatch):
    """
    Если том сервиса не смонтирован, secrets-init завершается ошибкой
    """
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    monkeypatch.setenv(SERVICES_VARIABLE, str(tmp_path / "absent"))
    monkeypatch.setenv(DIRECTORY_VARIABLE, str(secrets))

    assert main() == 1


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
    Worker получает в свой том только токен Credentials, Credentials знает этот токен
    """
    assert run(monkeypatch, tmp_path, EXECUTION_WORKER_CREDENTIALS_TOKEN="worker-seed") == 0

    services = tmp_path.parent / f"{tmp_path.name}-services"
    worker_files = sorted(path.name for path in (services / "execution-worker").iterdir())
    assert worker_files == ["execution-worker_credentials_token"]
    access = ServiceAccess.from_setting((tmp_path / "credentials_service_tokens").read_text())
    assert access.identify("worker-seed") == "execution-worker"
