"""
Создание недостающих ролей и схем сервисов в PostgreSQL
"""

from collections.abc import Iterable
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from psycopg import Connection, sql

from services.common.db.admin import ServiceAccount

# Блокировка не даёт двум одновременным запускам создавать одну роль наперегонки.
ADVISORY_LOCK_KEY: Final = 0x636F6E64  # "cond"

ROLE_EXISTS: Final = sql.SQL("SELECT 1 FROM pg_roles WHERE rolname = %s")
SCHEMA_EXISTS: Final = sql.SQL("SELECT 1 FROM pg_namespace WHERE nspname = %s")
CREATE_ROLE: Final = sql.SQL("CREATE ROLE {role} LOGIN PASSWORD {password}")
CREATE_SCHEMA: Final = sql.SQL("CREATE SCHEMA {schema} AUTHORIZATION {role}")


class Outcome(StrEnum):
    """
    Что преднастройка сделала с объектом базы
    """

    CREATED = "created"
    EXISTS = "exists"


@dataclass(frozen=True, slots=True)
class AccountReport:
    """
    Итог преднастройки одного сервиса
    """

    service: str
    role: str
    role_outcome: Outcome
    schema: str
    schema_outcome: Outcome


class DatabaseProvisioner:
    """
    Доводит базу до состояния, в котором у каждого сервиса есть роль и своя схема

    Существующие роли и схемы не меняются: пароль и владельца уже созданной роли
    администратор правит сам.
    """

    def __init__(self, connection: Connection) -> None:
        """
        Работать через подключение администратора
        """
        self._connection = connection

    def provision(self, accounts: Iterable[ServiceAccount]) -> list[AccountReport]:
        """
        Создать недостающие роли и схемы в одной транзакции
        """
        with self._connection.transaction():
            self._connection.execute("SELECT pg_advisory_xact_lock(%s)", (ADVISORY_LOCK_KEY,))
            return [self._provision_account(account) for account in accounts]

    def _provision_account(self, account: ServiceAccount) -> AccountReport:
        """
        Подготовить роль и схему одного сервиса
        """
        role = sql.Identifier(account.role)
        role_outcome = self._ensure(
            ROLE_EXISTS,
            account.role,
            CREATE_ROLE.format(role=role, password=sql.Literal(account.password)),
        )
        schema_outcome = self._ensure(
            SCHEMA_EXISTS,
            account.schema,
            CREATE_SCHEMA.format(schema=sql.Identifier(account.schema), role=role),
        )
        return AccountReport(
            service=account.service,
            role=account.role,
            role_outcome=role_outcome,
            schema=account.schema,
            schema_outcome=schema_outcome,
        )

    def _ensure(self, exists: sql.SQL, name: str, create: sql.Composed) -> Outcome:
        """
        Выполнить создание, только если объекта с таким именем ещё нет
        """
        if self._connection.execute(exists, (name,)).fetchone() is not None:
            return Outcome.EXISTS
        self._connection.execute(create)
        return Outcome.CREATED
