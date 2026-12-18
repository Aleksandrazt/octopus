"""
Подключение администратора PostgreSQL и учётные записи сервисов из тома секретов

Модуль общий для db-init, backup и exporter: все они работают с базой стенда от имени
администратора и читают пароли ролей сервисов из файлов, которые создаёт secrets-init.
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final, Self

from services.common.config import secret_setting

DB_PASSWORD_SUFFIX: Final = "_db_password"
SECRETS_DIR_VARIABLE: Final = "SECRETS_DIR"
DEFAULT_SECRETS_DIR: Final = "/run/octopus/secrets"
ENV_SOURCE: Final = "окружение администратора базы"
DEFAULT_HOST: Final = "postgres"
DEFAULT_PORT: Final = "5432"


class ConfigError(Exception):
    """
    Настройки администратора неполны или противоречат друг другу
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
    def from_env(cls, env: Mapping[str, str]) -> Self:
        """
        Собрать подключение из переменных образа PostgreSQL и адреса сервера

        Пароль берётся из POSTGRES_PASSWORD или из файла POSTGRES_PASSWORD_FILE.
        """
        return cls(
            host=env.get("DB_HOST", DEFAULT_HOST),
            port=int(env.get("DB_PORT", DEFAULT_PORT)),
            database=_required(env, "POSTGRES_DB"),
            user=_required(env, "POSTGRES_USER"),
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


def password_file(service: str) -> str:
    """
    Имя файла с паролем роли сервиса в томе секретов
    """
    return f"{service}{DB_PASSWORD_SUFFIX}"


def load_accounts(directory: Path) -> list[ServiceAccount]:
    """
    Собрать учётные записи сервисов из файлов <сервис>_db_password

    Роль и схема называются как сервис; файлы создаёт secrets-init.
    """
    files = sorted(directory.glob(f"*{DB_PASSWORD_SUFFIX}"))
    if not files:
        raise ConfigError(f"В {directory} нет файлов *{DB_PASSWORD_SUFFIX}")
    return [_account(path) for path in files]


def _account(path: Path) -> ServiceAccount:
    """
    Учётная запись сервиса по файлу с его паролем
    """
    service = path.name.removesuffix(DB_PASSWORD_SUFFIX)
    password = path.read_text("utf-8").strip()
    if not password:
        raise ConfigError(f"{path.name}: пустой пароль")
    return ServiceAccount(service=service, role=service, password=password)


def secrets_dir(env: Mapping[str, str] = os.environ) -> Path:
    """
    Каталог, куда смонтирован том с секретами
    """
    return Path(env.get(SECRETS_DIR_VARIABLE, DEFAULT_SECRETS_DIR))


def _required(values: Mapping[str, str], name: str) -> str:
    """
    Вернуть непустое значение или сообщить, где его не хватает
    """
    value = values.get(name)
    if not value:
        raise ConfigError(f"{ENV_SOURCE}: не задан {name}")
    return value


def _required_secret(env: Mapping[str, str], name: str) -> str:
    """
    Вернуть секрет из переменной или её файла или сообщить, что его нет
    """
    return _required({name: secret_setting(name, env)}, name)
