"""
Дамп и восстановление базы PostgreSQL утилитами pg_dump и pg_restore
"""

import os
import subprocess
from collections.abc import Iterable, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Final

import psycopg
from psycopg import sql

from services.common.db.admin import AdminSettings, ServiceAccount

MAINTENANCE_DATABASE: Final = "postgres"
OTHER_SESSIONS: Final = sql.SQL(
    "SELECT count(*) FROM pg_stat_activity WHERE datname = %s AND pid <> pg_backend_pid()"
)
ROLE_EXISTS: Final = sql.SQL("SELECT 1 FROM pg_roles WHERE rolname = %s")
CREATE_ROLE: Final = sql.SQL("CREATE ROLE {role} LOGIN PASSWORD {password}")
ALTER_PASSWORD: Final = sql.SQL("ALTER ROLE {role} WITH LOGIN PASSWORD {password}")
DROP_DATABASE: Final = sql.SQL("DROP DATABASE IF EXISTS {database}")
CREATE_DATABASE: Final = sql.SQL("CREATE DATABASE {database} OWNER {owner}")


class DatabaseBackupError(Exception):
    """
    Дамп или восстановление базы не удались
    """


class PostgresBackup:
    """
    Дамп базы стенда и её замена дампом из копии от имени администратора
    """

    def __init__(self, admin: AdminSettings) -> None:
        """
        Работать с базой и учётной записью администратора стенда
        """
        self._admin = admin

    @property
    def database(self) -> str:
        """
        Имя базы стенда
        """
        return self._admin.database

    def server_version(self) -> str:
        """
        Версия сервера PostgreSQL для описи копии
        """
        with self._connect(self._admin.password, self._admin.database) as connection:
            return str(connection.execute("SHOW server_version").fetchone()[0])

    def dump(self, target: Path) -> None:
        """
        Сохранить базу целиком в формате custom: схемы, данные и права
        """
        self._run(["pg_dump", "--format=custom", "--file", str(target)], self._admin.password)

    def replace(self, dump: Path, accounts: Sequence[ServiceAccount], admin_password: str) -> None:
        """
        Заменить базу стенда дампом и привести пароли ролей к секретам из копии

        Сначала проверяется, что к базе никто не подключён: сервисы остановлены.
        Повторный запуск после сбоя подключается и со старым, и с новым паролем.
        """
        candidates = (self._admin.password, admin_password)
        with self._connect_any(candidates, MAINTENANCE_DATABASE) as connection:
            self._ensure_idle(connection)
            with connection.transaction():
                self._sync_roles(connection, accounts, admin_password)
            self._recreate_database(connection)
        self._run(
            [
                "pg_restore",
                "--exit-on-error",
                "--single-transaction",
                "--dbname",
                self._admin.database,
                str(dump),
            ],
            admin_password,
        )

    def _ensure_idle(self, connection: psycopg.Connection) -> None:
        """
        Отказаться от замены, пока сервисы подключены к базе
        """
        sessions = connection.execute(OTHER_SESSIONS, (self._admin.database,)).fetchone()[0]
        if sessions:
            raise DatabaseBackupError(
                f"К базе {self._admin.database} подключено сеансов: {sessions}. "
                "Останови сервисы (docker compose stop) и повтори восстановление"
            )

    def _sync_roles(
        self,
        connection: psycopg.Connection,
        accounts: Iterable[ServiceAccount],
        admin_password: str,
    ) -> None:
        """
        Создать недостающие роли сервисов и задать всем ролям пароли из копии
        """
        connection.execute(
            ALTER_PASSWORD.format(
                role=sql.Identifier(self._admin.user), password=sql.Literal(admin_password)
            )
        )
        for account in accounts:
            exists = connection.execute(ROLE_EXISTS, (account.role,)).fetchone() is not None
            statement = ALTER_PASSWORD if exists else CREATE_ROLE
            connection.execute(
                statement.format(
                    role=sql.Identifier(account.role), password=sql.Literal(account.password)
                )
            )

    def _recreate_database(self, connection: psycopg.Connection) -> None:
        """
        Удалить базу стенда и создать пустую, чтобы в ней не осталось чужих объектов
        """
        database = sql.Identifier(self._admin.database)
        connection.execute(DROP_DATABASE.format(database=database))
        connection.execute(
            CREATE_DATABASE.format(database=database, owner=sql.Identifier(self._admin.user))
        )

    def _connect_any(self, passwords: Iterable[str], database: str) -> psycopg.Connection:
        """
        Подключиться первым подходящим паролем администратора
        """
        error: psycopg.OperationalError | None = None
        for password in dict.fromkeys(passwords):
            try:
                return self._connect(password, database)
            except psycopg.OperationalError as failure:
                error = failure
        raise DatabaseBackupError(f"Не удалось подключиться к PostgreSQL: {error}") from error

    def _connect(self, password: str, database: str) -> psycopg.Connection:
        """
        Подключение администратора без транзакции: DROP/CREATE DATABASE её не допускают
        """
        settings = replace(self._admin, password=password)
        return psycopg.connect(
            host=settings.host,
            port=settings.port,
            dbname=database,
            user=settings.user,
            password=settings.password,
            autocommit=True,
        )

    def _run(self, command: list[str], password: str) -> None:
        """
        Запустить утилиту PostgreSQL для базы стенда; пароль передаётся через окружение
        """
        env = {
            **os.environ,
            "PGHOST": self._admin.host,
            "PGPORT": str(self._admin.port),
            "PGUSER": self._admin.user,
            "PGDATABASE": self._admin.database,
            "PGPASSWORD": password,
        }
        result = subprocess.run(command, env=env, capture_output=True, text=True, check=False)
        if result.returncode != 0:
            raise DatabaseBackupError(f"{command[0]}: {result.stderr.strip() or result.returncode}")
