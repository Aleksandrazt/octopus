"""
Устройство таблиц схемы по системному каталогу PostgreSQL

Экспортер не знает моделей сервисов: колонки, первичные и внешние ключи он читает из
базы, в которую пишет, поэтому подходит к любой сборке блока.
"""

from dataclasses import dataclass, field
from typing import Final

import psycopg
from psycopg import sql

ALEMBIC_TABLE: Final = "alembic_version"
TABLES: Final = """
    SELECT c.oid, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = %s AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND c.relname <> %s
    ORDER BY c.relname
"""
COLUMNS: Final = """
    SELECT a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.atthasdef,
           a.attidentity <> '', a.attgenerated <> ''
    FROM pg_attribute a
    WHERE a.attrelid = %s AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attnum
"""
PRIMARY_KEY: Final = """
    SELECT a.attname
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
    WHERE i.indrelid = %s AND i.indisprimary
    ORDER BY array_position(i.indkey::int2[], a.attnum)
"""
FOREIGN_KEYS: Final = """
    SELECT
        ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(num, pos)
              JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.num
              ORDER BY k.pos),
        rn.nspname,
        rc.relname,
        ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(num, pos)
              JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.num
              ORDER BY k.pos)
    FROM pg_constraint con
    JOIN pg_class rc ON rc.oid = con.confrelid
    JOIN pg_namespace rn ON rn.oid = rc.relnamespace
    WHERE con.conrelid = %s AND con.contype = 'f'
    ORDER BY con.conname
"""
UNIQUE_KEYS: Final = """
    SELECT
        ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true)
              FROM generate_series(1, i.indnkeyatts) AS k ORDER BY k),
        pg_get_expr(i.indpred, i.indrelid, true)
    FROM pg_index i
    JOIN pg_class ic ON ic.oid = i.indexrelid
    WHERE i.indrelid = %s AND i.indisunique AND NOT i.indisprimary
    ORDER BY ic.relname
"""
REVISION_TABLE: Final = "SELECT to_regclass(format('%%I.%%I', %s::text, %s::text)) IS NOT NULL"


@dataclass(frozen=True, slots=True)
class Column:
    """
    Колонка таблицы и то, нужно ли ей значение при вставке
    """

    name: str
    type_sql: str
    not_null: bool
    has_default: bool
    identity: bool
    generated: bool

    @property
    def insertable(self) -> bool:
        """
        Значение колонки можно перенести: вычисляемые колонки PostgreSQL считает сам
        """
        return not self.generated

    @property
    def required(self) -> bool:
        """
        Без значения из архива строку не вставить
        """
        return self.not_null and not self.has_default and not self.identity and not self.generated


@dataclass(frozen=True, slots=True)
class ForeignKey:
    """
    Ссылка колонок таблицы на ключ другой таблицы
    """

    columns: tuple[str, ...]
    ref_schema: str
    ref_table: str
    ref_columns: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class UniqueKey:
    """
    Уникальный индекс кроме первичного ключа: колонки или выражения и условие индекса

    Выражения и условие взяты из каталога и ссылаются на колонки без имени таблицы,
    поэтому вычисляются в подзапросе к одной таблице.
    """

    expressions: tuple[str, ...]
    predicate: str | None = None


@dataclass(frozen=True, slots=True)
class Table:
    """
    Таблица схемы: колонки по порядку, первичный и внешние ключи
    """

    schema: str
    name: str
    columns: dict[str, Column]
    primary_key: tuple[str, ...] = ()
    foreign_keys: tuple[ForeignKey, ...] = field(default=())
    unique_keys: tuple[UniqueKey, ...] = field(default=())

    @property
    def insertable_columns(self) -> tuple[str, ...]:
        """
        Колонки, значения которых переносятся
        """
        return tuple(name for name, column in self.columns.items() if column.insertable)

    def depends_on(self) -> set[str]:
        """
        Другие таблицы той же схемы, на которые ссылается таблица
        """
        return {
            key.ref_table
            for key in self.foreign_keys
            if key.ref_schema == self.schema and key.ref_table != self.name
        }


def schema_migrated(connection: psycopg.Connection, schema: str) -> bool:
    """
    Установлен ли блок: в его схеме есть таблица миграций

    Пустые схемы всех сервисов создаёт db-init, поэтому одной схемы мало: блок
    считается установленным, когда его сервис хотя бы раз применил миграции.
    """
    return bool(connection.execute(REVISION_TABLE, (schema, ALEMBIC_TABLE)).fetchone()[0])


def read_tables(connection: psycopg.Connection, schema: str) -> dict[str, Table]:
    """
    Таблицы схемы без служебной таблицы Alembic
    """
    rows = connection.execute(TABLES, (schema, ALEMBIC_TABLE)).fetchall()
    return {name: _table(connection, schema, oid, name) for oid, name in rows}


def read_revision(connection: psycopg.Connection, schema: str) -> str | None:
    """
    Версия миграций схемы из её таблицы alembic_version
    """
    if not schema_migrated(connection, schema):
        return None
    query = sql.SQL("SELECT version_num FROM {}.{}").format(
        sql.Identifier(schema), sql.Identifier(ALEMBIC_TABLE)
    )
    row = connection.execute(query).fetchone()
    return str(row[0]) if row else None


def _table(connection: psycopg.Connection, schema: str, oid: int, name: str) -> Table:
    """
    Устройство одной таблицы по её oid
    """
    columns = {row[0]: Column(*row) for row in connection.execute(COLUMNS, (oid,))}
    primary_key = tuple(row[0] for row in connection.execute(PRIMARY_KEY, (oid,)))
    foreign_keys = tuple(
        ForeignKey(tuple(cols), ref_schema, ref_table, tuple(ref_cols))
        for cols, ref_schema, ref_table, ref_cols in connection.execute(FOREIGN_KEYS, (oid,))
    )
    unique_keys = tuple(
        UniqueKey(tuple(expressions), predicate)
        for expressions, predicate in connection.execute(UNIQUE_KEYS, (oid,))
    )
    return Table(schema, name, columns, primary_key, foreign_keys, unique_keys)


def dependency_order(tables: dict[str, Table]) -> list[str]:
    """
    Таблицы так, чтобы родительские шли раньше ссылающихся на них; циклы — в конце
    """
    ordered: list[str] = []
    remaining = dict(tables)
    while remaining:
        ready = sorted(
            name for name, table in remaining.items() if not (table.depends_on() & remaining.keys())
        )
        batch = ready or sorted(remaining)
        ordered += batch
        for name in batch:
            remaining.pop(name)
    return ordered
