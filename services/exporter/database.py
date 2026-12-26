"""
Перенос строк таблиц блоков через COPY: выгрузка снимка и слияние без дублей

Выгрузка всех блоков идёт в одной транзакции REPEATABLE READ, поэтому архив согласован
на момент запуска и стенд можно не останавливать.

Импорт ничего не удаляет. Строки архива загружаются во временные таблицы и вставляются
с ON CONFLICT DO NOTHING, поэтому повторный импорт того же архива ничего не добавляет.
Строку, которая на стенде уже есть, но отличается, ConflictPolicy разрешает обновить:
всегда или только если в архиве она изменена позже. Отличия, которые остались
неперенесёнными, считаются и попадают в отчёт. Строка,
ссылающаяся на запись, которой нет ни на стенде, ни в архиве, тоже пропускается, а не
обрывает импорт. Порядок вставки задают внешние ключи; ссылки
внутри одной таблицы и циклы досылаются повторными проходами.

Запись, которую на обоих стендах создали независимо, имеет разные id, но совпадает по
уникальному ключу (например, шаблон с тем же названием). Такая строка архива не
вставляется, а ссылки на неё в других строках архива переводятся на запись стенда,
чтобы зависимые строки не потерялись.
"""

import logging
from collections.abc import Callable, Iterable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Final

import psycopg
from psycopg import sql

from services.common.db.admin import AdminSettings
from services.exporter.archive import TableEntry
from services.exporter.blocks import ValueRewrites
from services.exporter.catalog import (
    ForeignKey,
    Table,
    UniqueKey,
    dependency_order,
    read_revision,
    read_tables,
    schema_migrated,
)
from services.exporter.conflicts import ConflictPolicy
from services.exporter.plan import BlockPlan, TablePlan, plan_block

logger = logging.getLogger(__name__)

COPY_CHUNK_BYTES: Final = 1024 * 1024
STAGE_PREFIX: Final = "_exchange_"
STAGE_ALIAS: Final = "s"
REFERENCE_ALIAS: Final = "r"
FALLBACK_TYPE: Final = sql.SQL("text")
UNUSABLE_KEY_ERRORS: Final = (psycopg.errors.UndefinedColumn, psycopg.errors.UndefinedFunction)
EXPORT_COPY: Final = sql.SQL(
    "COPY (SELECT {columns} FROM {table}{order}) TO STDOUT (FORMAT csv, HEADER true)"
)
IMPORT_COPY: Final = sql.SQL("COPY {stage} ({columns}) FROM STDIN (FORMAT csv, HEADER MATCH)")
CREATE_STAGE: Final = sql.SQL("CREATE TEMP TABLE {stage} ({columns}) ON COMMIT DROP")
COUNT: Final = sql.SQL("SELECT count(*) FROM {table}")
REWRITE: Final = sql.SQL(
    "UPDATE {stage} SET {column} = m.new FROM (VALUES {values}) AS m(old, new) "
    "WHERE {stage}.{column} = m.old"
)
INSERT: Final = sql.SQL(
    "INSERT INTO {table} ({columns}){overriding} SELECT {values} FROM {stage} AS {alias}"
    "{where} ON CONFLICT DO NOTHING"
)
OVERRIDING: Final = sql.SQL(" OVERRIDING SYSTEM VALUE")
MATCH_PREFIX: Final = "_exchange_match_"
UNIQUE_SIDE: Final = sql.SQL("SELECT {pk} AS pk, {keys} FROM {table}{where}")
UNIQUE_MATCH: Final = sql.SQL(
    "SELECT s.pk, t.pk FROM ({stage_side}) AS s JOIN ({target_side}) AS t ON {join} "
    "WHERE s.pk <> t.pk AND NOT EXISTS (SELECT 1 FROM {table} AS x WHERE x.{pk} = s.pk)"
)
# Строка архива может совпасть с разными записями стенда по разным ключам: такую
# строку не с чем однозначно связать, она остаётся несвязанной и попадает в отчёт
CREATE_MATCHES: Final = sql.SQL(
    "CREATE TEMP TABLE {matches} ON COMMIT DROP AS "
    "SELECT old, (array_agg(DISTINCT new))[1] AS new, count(DISTINCT new) AS candidates "
    "FROM ({union}) AS found(old, new) GROUP BY old"
)
COUNT_MATCHES: Final = sql.SQL(
    "SELECT count(*) FILTER (WHERE candidates = 1), count(*) FILTER (WHERE candidates > 1) "
    "FROM {matches}"
)
REMAP: Final = sql.SQL(
    "UPDATE {stage} SET {column} = m.new FROM {matches} AS m "
    "WHERE {stage}.{column} = m.old AND m.candidates = 1"
)
CREATED_COLUMN: Final = "created_at"
UPDATED_COLUMN: Final = "updated_at"
# Время записи само по себе отличием не считается: важно содержимое
TIME_COLUMNS: Final = frozenset({CREATED_COLUMN, UPDATED_COLUMN})
TARGET_ALIAS: Final = "t"
UPDATE: Final = sql.SQL(
    "UPDATE {table} AS t SET {assignments} FROM {source} WHERE {pairs} AND {condition}"
)
DIFFERING_ROWS: Final = sql.SQL(
    "SELECT s.ctid::text FROM {table} AS t, {source} WHERE {pairs} AND {condition}"
)
COUNT_DIFFERING: Final = sql.SQL(
    "SELECT count(*) FROM {table} AS t, {source} WHERE {pairs} AND {differs}"
)
CHANGED_LATER: Final = sql.SQL("s.updated_at > t.updated_at")
# Запись с тем же уникальным ключом, но другим id стенд создал сам, например стартовый
# шаблон при установке. Он «новее» архива, но его никто не правил: важнее правки архива
EDITED_ONLY_IN_ARCHIVE: Final = sql.SQL(
    "m.new IS NOT NULL AND t.updated_at <= t.created_at AND s.updated_at > s.created_at"
)
SERIAL_SEQUENCE: Final = "SELECT pg_get_serial_sequence(%s, %s)"
SYNC_SEQUENCE: Final = sql.SQL(
    "SELECT setval(%(sequence)s::regclass, GREATEST(COALESCE(max({column}), 1), "
    "COALESCE(pg_sequence_last_value(%(sequence)s::regclass), 1))) FROM {table}"
)


class ExchangeError(Exception):
    """
    Выгрузка или загрузка строк не удалась
    """


@dataclass(frozen=True, slots=True)
class ExportedBlock:
    """
    Версия схемы и таблицы блока, выгруженные в архив
    """

    revision: str | None
    tables: dict[str, TableEntry]


@dataclass(frozen=True, slots=True)
class TableResult:
    """
    Сколько строк таблицы было в архиве и сколько добавлено на стенд
    """

    offered: int
    inserted: int
    matched: int = 0
    ambiguous: int = 0
    updated: int = 0
    kept: int = 0

    @property
    def skipped(self) -> int:
        """
        Строки, которые уже были на стенде или ссылаются на отсутствующие записи

        Сюда входят и совпавшие по уникальному ключу: однозначно (matched) и с
        несколькими записями стенда сразу (ambiguous). Среди пропущенных kept строк
        отличаются от записей стенда: их версия из архива не перенесена.
        """
        return self.offered - self.inserted - self.updated


@dataclass(frozen=True, slots=True)
class _Stage:
    """
    Временная таблица со строками архива и план её переноса
    """

    name: sql.Identifier
    plan: TablePlan
    table: Table


@dataclass(frozen=True, slots=True)
class _Matches:
    """
    Строки архива, совпавшие с записями стенда по уникальному ключу

    table — временная таблица пар «id архива, id стенда», если такие совпадения есть.
    """

    single: int = 0
    several: int = 0
    table: sql.Identifier | None = None


class PostgresExchange:
    """
    Строки таблиц блоков в базе стенда от имени администратора
    """

    def __init__(self, admin: AdminSettings) -> None:
        """
        Работать с базой стенда учётной записью администратора
        """
        self._admin = admin

    def server_version(self) -> str:
        """
        Версия сервера для описи архива
        """
        with self._connect() as connection:
            return str(connection.execute("SHOW server_version").fetchone()[0])

    def installed(self, schemas: list[str]) -> set[str]:
        """
        Какие из схем есть в базе: блок установлен и его миграции применены
        """
        with self._connect() as connection:
            return {schema for schema in schemas if schema_migrated(connection, schema)}

    def export(
        self, schemas: Mapping[str, str], path_for: Callable[[str, str], Path]
    ) -> dict[str, ExportedBlock]:
        """
        Выгрузить таблицы схем блоков одним согласованным снимком

        schemas — {блок: схема}, path_for(блок, таблица) — файл для строк таблицы.
        """
        with self._connect() as connection:
            connection.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
            connection.read_only = True
            with connection.transaction():
                return {
                    block: self._export_schema(connection, block, schema, path_for)
                    for block, schema in schemas.items()
                }

    def plan(
        self, schema: str, tables: Mapping[str, TableEntry], *, allow_partial: bool
    ) -> BlockPlan:
        """
        Сопоставить таблицы архива со схемой стенда, ничего не меняя
        """
        with self._connect() as connection:
            return plan_block(tables, read_tables(connection, schema), allow_partial=allow_partial)

    def merge(
        self,
        schema: str,
        plan: BlockPlan,
        path_for: Callable[[str], Path],
        rewrites: ValueRewrites,
        *,
        dry_run: bool,
        on_conflict: ConflictPolicy = ConflictPolicy.KEEP,
        update_matched: bool = True,
    ) -> dict[str, TableResult]:
        """
        Добавить строки архива, которых нет на стенде, одной транзакцией блока

        on_conflict решает судьбу строк, которые на стенде есть, но отличаются.
        update_matched=False запрещает менять записи с другим id, совпавшие только по
        уникальному ключу. При dry_run транзакция откатывается: видно, сколько строк добавилось бы.
        """
        try:
            with self._connect() as connection:
                with connection.transaction(force_rollback=dry_run):
                    return self._merge(
                        connection,
                        schema,
                        plan,
                        path_for,
                        rewrites,
                        dry_run,
                        on_conflict,
                        update_matched,
                    )
        except psycopg.Error as error:
            raise ExchangeError(f"Схема {schema}: {error}") from error

    def _export_schema(
        self,
        connection: psycopg.Connection,
        block: str,
        schema: str,
        path_for: Callable[[str, str], Path],
    ) -> ExportedBlock:
        """
        Выгрузить все таблицы одной схемы в CSV
        """
        tables = read_tables(connection, schema)
        return ExportedBlock(
            revision=read_revision(connection, schema),
            tables={
                name: _export_table(connection, table, path_for(block, name))
                for name, table in tables.items()
            },
        )

    def _merge(
        self,
        connection: psycopg.Connection,
        schema: str,
        plan: BlockPlan,
        path_for: Callable[[str], Path],
        rewrites: ValueRewrites,
        dry_run: bool,
        on_conflict: ConflictPolicy,
        update_matched: bool,
    ) -> dict[str, TableResult]:
        """
        Загрузить строки во временные таблицы, вставить новые и обновить отличающиеся
        """
        tables = read_tables(connection, schema)
        stages = {
            table_plan.name: _stage(
                connection, index, table_plan, tables[table_plan.name], path_for(table_plan.name)
            )
            for index, table_plan in enumerate(plan.tables)
        }
        for stage in stages.values():
            _rewrite(connection, stage, rewrites)
        offered = {name: _count(connection, stage.name) for name, stage in stages.items()}
        matches = _match_existing(connection, stages)
        inserted = _insert_until_stable(connection, stages)
        updated = {
            name: _update(connection, stage, matches[name], on_conflict, update_matched)
            for name, stage in stages.items()
        }
        if any(updated.values()):
            # Обновление могло освободить уникальный ключ, который мешал вставке
            for name, count in _insert_until_stable(connection, stages).items():
                inserted[name] += count
        if not dry_run:
            for stage in stages.values():
                _sync_sequences(connection, stage.table)
        return {
            name: TableResult(
                offered=offered[name],
                inserted=inserted[name],
                matched=matches[name].single,
                ambiguous=matches[name].several,
                updated=updated[name],
                kept=_count_differing(connection, stage, matches[name]),
            )
            for name, stage in stages.items()
        }

    @contextmanager
    def _connect(self) -> Iterator[psycopg.Connection]:
        """
        Подключение администратора к базе стенда
        """
        try:
            connection = psycopg.connect(
                host=self._admin.host,
                port=self._admin.port,
                dbname=self._admin.database,
                user=self._admin.user,
                password=self._admin.password,
            )
        except psycopg.OperationalError as error:
            raise ExchangeError(f"Не удалось подключиться к PostgreSQL: {error}") from error
        with connection:
            yield connection


def _qualified(table: Table) -> sql.Composed:
    """
    Полное имя таблицы для SQL
    """
    return sql.Identifier(table.schema, table.name)


def _column_list(columns: tuple[str, ...], alias: str | None = None) -> sql.Composed:
    """
    Список колонок через запятую, при необходимости с псевдонимом таблицы
    """
    names = [
        sql.Identifier(alias, column) if alias else sql.Identifier(column) for column in columns
    ]
    return sql.SQL(", ").join(names)


def _export_table(connection: psycopg.Connection, table: Table, target: Path) -> TableEntry:
    """
    Выгрузить строки таблицы в CSV с заголовком в порядке первичного ключа
    """
    columns = table.insertable_columns
    order = (
        sql.SQL(" ORDER BY {}").format(_column_list(table.primary_key))
        if table.primary_key
        else sql.SQL("")
    )
    query = EXPORT_COPY.format(columns=_column_list(columns), table=_qualified(table), order=order)
    target.parent.mkdir(parents=True, exist_ok=True)
    with connection.cursor() as cursor, cursor.copy(query) as copy, target.open("wb") as output:
        for data in copy:
            output.write(data)
    rows = connection.execute(COUNT.format(table=_qualified(table))).fetchone()[0]
    return TableEntry(columns=columns, rows=int(rows))


def _stage(
    connection: psycopg.Connection, index: int, plan: TablePlan, table: Table, source: Path
) -> _Stage:
    """
    Создать временную таблицу с колонками архива и загрузить в неё CSV

    Колонки, которые переносятся, получают тип колонки стенда: значение, которое не
    приводится к нему, остановит импорт блока ещё до вставки.
    """
    name = sql.Identifier(f"{STAGE_PREFIX}{index}")
    definitions = sql.SQL(", ").join(
        sql.SQL("{} {}").format(
            sql.Identifier(column),
            sql.SQL(table.columns[column].type_sql) if column in plan.columns else FALLBACK_TYPE,
        )
        for column in plan.source_columns
    )
    connection.execute(CREATE_STAGE.format(stage=name, columns=definitions))
    query = IMPORT_COPY.format(stage=name, columns=_column_list(plan.source_columns))
    with connection.cursor() as cursor, cursor.copy(query) as copy, source.open("rb") as data:
        while chunk := data.read(COPY_CHUNK_BYTES):
            copy.write(chunk)
    return _Stage(name, plan, table)


def _rewrite(connection: psycopg.Connection, stage: _Stage, rewrites: ValueRewrites) -> None:
    """
    Заменить значения колонок строк архива по правилам блока
    """
    for column, mapping in rewrites.items():
        if column not in stage.plan.columns or not mapping:
            continue
        values = sql.SQL(", ").join(
            sql.SQL("({}, {})").format(sql.Literal(old), sql.Literal(new))
            for old, new in mapping.items()
        )
        connection.execute(
            REWRITE.format(stage=stage.name, column=sql.Identifier(column), values=values)
        )


def _count(connection: psycopg.Connection, stage: sql.Identifier) -> int:
    """
    Число строк во временной таблице
    """
    return int(connection.execute(COUNT.format(table=stage)).fetchone()[0])


def _match_existing(
    connection: psycopg.Connection, stages: Mapping[str, _Stage]
) -> dict[str, _Matches]:
    """
    Перевести ссылки на строки архива, совпавшие с записями стенда, на id стенда

    Возвращает совпадения по таблицам. Таблицы
    обходятся от родителей к детям: после замены ссылок совпадение дочерней строки по
    ключу, включающему ссылку, тоже находится.
    """
    order = dependency_order({name: stage.table for name, stage in stages.items()})
    found: dict[str, _Matches] = {}
    for index, name in enumerate(order):
        stage = stages[name]
        matches = sql.Identifier(f"{MATCH_PREFIX}{index}")
        found[name] = _find_matches(connection, stage, matches)
        if found[name].single:
            _remap_references(connection, stage, stages.values(), matches)
    return found


def _find_matches(
    connection: psycopg.Connection, stage: _Stage, matches: sql.Identifier
) -> _Matches:
    """
    Собрать во временную таблицу пары (id архива, id стенда) по уникальным ключам

    Ключ, выражение которого не вычисляется на строках архива (например, его колонки
    нет в архиве другой сборки), пропускается.
    """
    table = stage.table
    if len(table.primary_key) != 1 or table.primary_key[0] not in stage.plan.columns:
        return _Matches()
    queries = [
        query for key in table.unique_keys if (query := _usable_match(connection, stage, key))
    ]
    if not queries:
        return _Matches()
    union = sql.SQL(" UNION ").join(queries)
    connection.execute(CREATE_MATCHES.format(matches=matches, union=union))
    single, several = connection.execute(COUNT_MATCHES.format(matches=matches)).fetchone()
    return _Matches(int(single), int(several), matches if single else None)


def _usable_match(
    connection: psycopg.Connection, stage: _Stage, key: UniqueKey
) -> sql.Composed | None:
    """
    Запрос совпадений по одному уникальному ключу, если он вычисляется на архиве
    """
    pk = sql.Identifier(stage.table.primary_key[0])
    keys = sql.SQL(", ").join(
        sql.SQL("({}) AS {}").format(sql.SQL(expression), sql.Identifier(f"k{position}"))
        for position, expression in enumerate(key.expressions)
    )
    where = sql.SQL(" WHERE ({})").format(sql.SQL(key.predicate)) if key.predicate else sql.SQL("")
    join = sql.SQL(" AND ").join(
        sql.SQL("s.{0} = t.{0}").format(sql.Identifier(f"k{position}"))
        for position in range(len(key.expressions))
    )
    query = UNIQUE_MATCH.format(
        stage_side=UNIQUE_SIDE.format(pk=pk, keys=keys, table=stage.name, where=where),
        target_side=UNIQUE_SIDE.format(
            pk=pk, keys=keys, table=_qualified(stage.table), where=where
        ),
        join=join,
        table=_qualified(stage.table),
        pk=pk,
    )
    try:
        with connection.transaction():
            connection.execute(sql.SQL("EXPLAIN ") + query)
    except UNUSABLE_KEY_ERRORS as error:
        logger.warning(
            "%s: уникальный ключ (%s) не вычисляется на строках архива, "
            "совпадения по нему не ищутся: %s",
            stage.plan.name,
            ", ".join(key.expressions),
            error.diag.message_primary,
        )
        return None
    return query


def _remap_references(
    connection: psycopg.Connection,
    parent: _Stage,
    stages: Iterable[_Stage],
    matches: sql.Identifier,
) -> None:
    """
    Заменить в строках архива ссылки на совпавшие строки родителя
    """
    target = (parent.table.schema, parent.table.name, parent.table.primary_key)
    for stage in stages:
        for key in stage.table.foreign_keys:
            refers = (key.ref_schema, key.ref_table, key.ref_columns) == target
            if refers and len(key.columns) == 1 and key.columns[0] in stage.plan.columns:
                connection.execute(
                    REMAP.format(
                        stage=stage.name, column=sql.Identifier(key.columns[0]), matches=matches
                    )
                )


def _insert_until_stable(
    connection: psycopg.Connection, stages: Mapping[str, _Stage]
) -> dict[str, int]:
    """
    Вставлять строки проходами, пока очередной проход что-то добавляет

    Запрос не видит строк, которые вставил сам, поэтому за проход добавляется один
    уровень ссылок внутри таблицы, а строка, родитель которой лежит в более поздней
    таблице, ждёт следующего прохода. Каждый проход, кроме последнего, вставляет хотя
    бы одну новую строку, а строк в архиве конечное число, поэтому цикл завершается.
    """
    order = dependency_order({name: stage.table for name, stage in stages.items()})
    inserted = dict.fromkeys(stages, 0)
    progress = True
    while progress:
        added = {name: _insert(connection, stages[name]) for name in order}
        for name, count in added.items():
            inserted[name] += count
        progress = any(added.values())
    return inserted


def _insert(connection: psycopg.Connection, stage: _Stage) -> int:
    """
    Вставить строки временной таблицы, которых нет на стенде и чьи ссылки разрешимы
    """
    columns = stage.plan.columns
    conditions = [
        _reference_condition(key)
        for key in stage.table.foreign_keys
        if set(key.columns) <= set(columns)
    ]
    where = sql.SQL(" WHERE ") + sql.SQL(" AND ").join(conditions) if conditions else sql.SQL("")
    identity = any(stage.table.columns[column].identity for column in columns)
    query = INSERT.format(
        table=_qualified(stage.table),
        columns=_column_list(columns),
        overriding=OVERRIDING if identity else sql.SQL(""),
        values=_column_list(columns, STAGE_ALIAS),
        stage=stage.name,
        alias=sql.Identifier(STAGE_ALIAS),
        where=where,
    )
    return connection.execute(query).rowcount


def _update(
    connection: psycopg.Connection,
    stage: _Stage,
    matches: _Matches,
    policy: ConflictPolicy,
    update_matched: bool,
) -> int:
    """
    Перенести в записи стенда отличающиеся строки архива, если это разрешает политика

    Строка, чей новый уникальный ключ занят другой записью, остаётся прежней: тогда
    строки обновляются по одной, чтобы она не отменила остальные.
    """
    newer = _newer_condition(stage, matches)
    if policy is ConflictPolicy.KEEP or not _content_columns(stage):
        return 0
    if policy is ConflictPolicy.NEWER and newer is None:
        return 0
    conditions = [_differs(stage)]
    if policy is ConflictPolicy.NEWER:
        conditions.append(newer)
    if matches.table and not update_matched:
        conditions.append(sql.SQL("m.new IS NULL"))
    columns = stage.plan.columns
    conditions += [
        _reference_condition(key)
        for key in stage.table.foreign_keys
        if set(key.columns) <= set(columns)
    ]
    parts = {**_pairing(stage, matches), "condition": sql.SQL(" AND ").join(conditions)}
    assignments = sql.SQL(", ").join(
        sql.SQL("{} = {}").format(sql.Identifier(column), sql.Identifier(STAGE_ALIAS, column))
        for column in columns
        if column not in stage.table.primary_key and not stage.table.columns[column].identity
    )
    query = UPDATE.format(assignments=assignments, **parts)
    try:
        with connection.transaction():
            return connection.execute(query).rowcount
    except psycopg.errors.UniqueViolation:
        rows = connection.execute(DIFFERING_ROWS.format(**parts)).fetchall()
        return sum(_update_row(connection, query, row) for (row,) in rows)


def _update_row(connection: psycopg.Connection, query: sql.Composed, row: str) -> int:
    """
    Обновить запись стенда по одной строке архива; занятый уникальный ключ — не ошибка
    """
    try:
        with connection.transaction():
            single = query + sql.SQL(" AND s.ctid = {}::tid").format(sql.Literal(row))
            return connection.execute(single).rowcount
    except psycopg.errors.UniqueViolation:
        return 0


def _count_differing(connection: psycopg.Connection, stage: _Stage, matches: _Matches) -> int:
    """
    Сколько записей стенда всё ещё отличаются от своих строк в архиве
    """
    if not _content_columns(stage):
        return 0
    query = COUNT_DIFFERING.format(differs=_differs(stage), **_pairing(stage, matches))
    return int(connection.execute(query).fetchone()[0])


def _content_columns(stage: _Stage) -> tuple[str, ...]:
    """
    Колонки с содержимым записи; пусто, если строку архива не сопоставить с записью стенда

    Без первичного ключа сопоставлять нечего. Номер, который база выдаёт сама, запись не
    определяет: под одним номером у двух стендов лежат разные строки, например события
    журнала доступа.
    """
    key = set(stage.table.primary_key)
    if not key or not key <= set(stage.plan.columns):
        return ()
    if any(stage.table.columns[column].identity for column in key):
        return ()
    return tuple(column for column in stage.plan.columns if column not in key | TIME_COLUMNS)


def _differs(stage: _Stage) -> sql.Composed:
    """
    Содержимое строки архива отличается от записи стенда

    Значения сравниваются текстом: у типа json, например, нет оператора равенства.
    """
    return sql.SQL("({})").format(
        sql.SQL(" OR ").join(
            sql.SQL("{}::text IS DISTINCT FROM {}::text").format(
                sql.Identifier(TARGET_ALIAS, column), sql.Identifier(STAGE_ALIAS, column)
            )
            for column in _content_columns(stage)
        )
    )


def _pairing(stage: _Stage, matches: _Matches) -> dict[str, sql.Composable]:
    """
    Таблица стенда, источник строк архива и условие, связывающее строку с её записью
    """
    source = sql.SQL("{} AS s").format(stage.name)
    key = stage.table.primary_key
    keys = {column: sql.SQL("s.{}").format(sql.Identifier(column)) for column in key}
    if matches.table:
        (column,) = key
        source = sql.SQL("{} LEFT JOIN {} AS m ON m.old = s.{} AND m.candidates = 1").format(
            source, matches.table, sql.Identifier(column)
        )
        keys = {column: sql.SQL("COALESCE(m.new, {})").format(keys[column])}
    pairs = sql.SQL(" AND ").join(
        sql.SQL("{} = {}").format(sql.Identifier(TARGET_ALIAS, column), value)
        for column, value in keys.items()
    )
    return {"table": _qualified(stage.table), "source": source, "pairs": pairs}


def _newer_condition(stage: _Stage, matches: _Matches) -> sql.Composable | None:
    """
    Версия архива новее; None — у таблицы нет времени изменения, сравнить нечем
    """
    columns = set(stage.plan.columns)
    if UPDATED_COLUMN not in columns:
        return None
    if matches.table and CREATED_COLUMN in columns:
        return sql.SQL("({} OR ({}))").format(CHANGED_LATER, EDITED_ONLY_IN_ARCHIVE)
    return CHANGED_LATER


def _reference_condition(key: ForeignKey) -> sql.Composed:
    """
    Условие MATCH SIMPLE: ссылка пуста или запись, на которую она указывает, есть
    """
    nulls = [
        sql.SQL("{} IS NULL").format(sql.Identifier(STAGE_ALIAS, column)) for column in key.columns
    ]
    matches = sql.SQL(" AND ").join(
        sql.SQL("{} = {}").format(
            sql.Identifier(REFERENCE_ALIAS, ref_column), sql.Identifier(STAGE_ALIAS, column)
        )
        for column, ref_column in zip(key.columns, key.ref_columns, strict=True)
    )
    exists = sql.SQL("EXISTS (SELECT 1 FROM {} AS {} WHERE {})").format(
        sql.Identifier(key.ref_schema, key.ref_table), sql.Identifier(REFERENCE_ALIAS), matches
    )
    return sql.SQL("({})").format(sql.SQL(" OR ").join([*nulls, exists]))


def _sync_sequences(connection: psycopg.Connection, table: Table) -> None:
    """
    Сдвинуть последовательности целочисленных ключей за вставленные значения

    Иначе следующая запись, созданная на стенде, получила бы уже занятый номер.
    """
    qualified = _qualified(table).as_string(connection)
    for column in table.columns.values():
        if not (column.identity or column.has_default):
            continue
        sequence = connection.execute(SERIAL_SEQUENCE, (qualified, column.name)).fetchone()[0]
        if sequence:
            query = SYNC_SEQUENCE.format(
                column=sql.Identifier(column.name), table=_qualified(table)
            )
            connection.execute(query, {"sequence": sequence})
