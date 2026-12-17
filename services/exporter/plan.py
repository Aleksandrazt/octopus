"""
Совместимость таблиц архива со схемой стенда другой сборки

Блоки собираются отдельно, поэтому версия схемы в архиве и на стенде может отличаться.
Строки переносятся по совпадающим колонкам. Если на стенде нет таблицы или колонки
из архива, часть данных потеряется: такой блок импортируется только с явным
разрешением. Если стенду нужна колонка, которой нет в архиве, строку не вставить.
"""

from collections.abc import Mapping
from dataclasses import dataclass

from services.exporter.archive import TableEntry
from services.exporter.catalog import Table


@dataclass(frozen=True, slots=True)
class TablePlan:
    """
    Как переносить одну таблицу: какие колонки берутся и что теряется
    """

    name: str
    source_columns: tuple[str, ...]
    columns: tuple[str, ...]
    dropped_columns: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class BlockPlan:
    """
    План переноса блока: таблицы, предупреждения и причины отказа
    """

    tables: tuple[TablePlan, ...]
    warnings: tuple[str, ...] = ()
    problems: tuple[str, ...] = ()

    @property
    def possible(self) -> bool:
        """
        Блок можно импортировать
        """
        return not self.problems


def plan_block(
    source: Mapping[str, TableEntry], target: Mapping[str, Table], *, allow_partial: bool
) -> BlockPlan:
    """
    Сопоставить таблицы архива с таблицами стенда
    """
    tables: list[TablePlan] = []
    warnings: list[str] = []
    problems: list[str] = []
    for name, entry in source.items():
        table = target.get(name)
        if table is None:
            loss = f"таблицы {name} нет на стенде, её строк: {entry.rows}"
            (warnings if allow_partial else problems).append(loss)
            continue
        plan, loss, missing = _plan_table(name, entry, table)
        if missing:
            problems.append(f"{name}: на стенде обязательны колонки {', '.join(missing)}")
            continue
        if loss:
            (warnings if allow_partial else problems).append(loss)
        tables.append(plan)
    return BlockPlan(tuple(tables), tuple(warnings), tuple(problems))


def _plan_table(name: str, entry: TableEntry, table: Table) -> tuple[TablePlan, str, list[str]]:
    """
    План одной таблицы, описание потерь и обязательные колонки, которых нет в архиве
    """
    insertable = set(table.insertable_columns)
    columns = tuple(column for column in entry.columns if column in insertable)
    dropped = tuple(column for column in entry.columns if column not in insertable)
    missing = [
        column.name
        for column in table.columns.values()
        if column.required and column.name not in entry.columns
    ]
    loss = f"{name}: на стенде нет колонок {', '.join(dropped)}" if dropped else ""
    return TablePlan(name, entry.columns, columns, dropped), loss, missing
