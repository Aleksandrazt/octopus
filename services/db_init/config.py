"""
Настройки администратора и учётные записи сервисов для преднастройки базы
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

from services.common.config import secret_setting

PASSWORD_FILE_SUFFIX: Final = "_db_password"
SECRETS_DIR_VARIABLE: Final = "SECRETS_DIR"
DEFAULT_SECRETS_DIR: Final = "/run/conductor/secrets"
ENV_SOURCE: Final = "окружение db-init"
DEFAULT_HOST: Final = "postgres"
DEFAULT_PORT: Final = "5432"


class ConfigError(Exception):
    """
    Настройки преднастройки неполны или противоречат друг другу
    """


@dataclass(frozen=True, slots=True)
class AdminSettings:
    """
    Подключение администратора PostgreSQL
    """

    host: str
    port: int
    database: str
    user: str
    password: str = field(repr=False)

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> "AdminSettings":
        """
        Собрать подключение из переменных образа PostgreSQL и адреса сервера

        Пароль берётся из POSTGRES_PASSWORD или из файла POSTGRES_PASSWORD_FILE.
        """
        return cls(
            host=env.get("DB_HOST", DEFAULT_HOST),
            port=int(env.get("DB_PORT", DEFAULT_PORT)),
            database=_required(env, "POSTGRES_DB", ENV_SOURCE),
            user=_required(env, "POSTGRES_USER", ENV_SOURCE),
            password=_required_secret(env, "POSTGRES_PASSWORD"),
        )


@dataclass(frozen=True, slots=True)
class ServiceAccount:
    """
    Роль сервиса и схема, которой она владеет
    """

    service: str
    role: str
    password: str = field(repr=False)

    @property
    def schema(self) -> str:
        """
        Имя схемы совпадает с именем сервиса, как в его миграциях
        """
        return self.service


def load_accounts(directory: Path) -> list[ServiceAccount]:
    """
    Собрать учётные записи сервисов из файлов <сервис>_db_password

    Роль и схема называются как сервис; файлы создаёт secrets-init.
    """
    files = sorted(directory.glob(f"*{PASSWORD_FILE_SUFFIX}"))
    if not files:
        raise ConfigError(f"В {directory} нет файлов *{PASSWORD_FILE_SUFFIX}")
    return [_account(path) for path in files]


def _account(path: Path) -> ServiceAccount:
    """
    Учётная запись сервиса по файлу с его паролем
    """
    service = path.name.removesuffix(PASSWORD_FILE_SUFFIX)
    password = path.read_text("utf-8").strip()
    if not password:
        raise ConfigError(f"{path.name}: пустой пароль")
    return ServiceAccount(service=service, role=service, password=password)


def secrets_dir() -> Path:
    """
    Каталог, куда смонтирован том с секретами
    """
    return Path(os.environ.get(SECRETS_DIR_VARIABLE, DEFAULT_SECRETS_DIR))


def _required(values: Mapping[str, str | None], name: str, source: str) -> str:
    """
    Вернуть непустое значение или сообщить, где его не хватает
    """
    value = values.get(name)
    if not value:
        raise ConfigError(f"{source}: не задан {name}")
    return value


def _required_secret(env: Mapping[str, str], name: str) -> str:
    """
    Вернуть секрет из переменной или её файла или сообщить, что его нет
    """
    return _required({name: secret_setting(name, env)}, name, ENV_SOURCE)
