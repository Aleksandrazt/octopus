"""
Настройки администратора и учётные записи сервисов для преднастройки базы
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

from dotenv import dotenv_values

ENV_DIR_VARIABLE: Final = "DB_INIT_ENV_DIR"
DEFAULT_ENV_DIR: Final = "/run/conductor/services"
ENV_FILE_PATTERN: Final = "*.env"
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
        """
        return cls(
            host=env.get("DB_HOST", DEFAULT_HOST),
            port=int(env.get("DB_PORT", DEFAULT_PORT)),
            database=_required(env, "POSTGRES_DB", "окружение db-init"),
            user=_required(env, "POSTGRES_USER", "окружение db-init"),
            password=_required(env, "POSTGRES_PASSWORD", "окружение db-init"),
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

    @classmethod
    def from_env_file(cls, path: Path, database: str) -> "ServiceAccount":
        """
        Прочитать DB_USER и DB_PASSWORD из .env сервиса и сверить имя базы
        """
        values = {key: value for key, value in dotenv_values(path).items() if value}
        source = path.name
        service_database = _required(values, "DB_NAME", source)
        if service_database != database:
            raise ConfigError(
                f"{source}: DB_NAME={service_database}, а db-init готовит базу {database}"
            )
        return cls(
            service=path.stem,
            role=_required(values, "DB_USER", source),
            password=_required(values, "DB_PASSWORD", source),
        )


def load_accounts(env_dir: Path, database: str) -> list[ServiceAccount]:
    """
    Загрузить учётные записи из всех .env сервисов в каталоге
    """
    files = sorted(env_dir.glob(ENV_FILE_PATTERN))
    if not files:
        raise ConfigError(f"В {env_dir} нет файлов {ENV_FILE_PATTERN} сервисов")
    return [ServiceAccount.from_env_file(path, database) for path in files]


def env_dir() -> Path:
    """
    Каталог, куда смонтированы .env сервисов
    """
    return Path(os.environ.get(ENV_DIR_VARIABLE, DEFAULT_ENV_DIR))


def _required(values: Mapping[str, str | None], name: str, source: str) -> str:
    """
    Вернуть непустое значение или сообщить, где его не хватает
    """
    value = values.get(name)
    if not value:
        raise ConfigError(f"{source}: не задан {name}")
    return value
