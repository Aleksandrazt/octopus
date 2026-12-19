"""
Правила шаблонов особых записей: проверка значений по полям и сборка заголовка
"""

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from types import MappingProxyType
from typing import Any, Final, Protocol

from services.diary.enums import ColumnKind, FieldKind

__all__ = [
    "DATE_PLACEHOLDER",
    "MAX_TITLE_LENGTH",
    "InvalidTitlePatternError",
    "InvalidValuesError",
    "NumberLimits",
    "TemplateRules",
    "check_entry_values",
    "check_title_pattern",
    "format_day",
    "format_scalar",
    "is_number",
    "row_fits",
    "value_fits",
]

MAX_TITLE_LENGTH: Final = 200
# Подстановка в шаблоне заголовка: {дата} или {подпись поля}
PLACEHOLDER: Final = re.compile(r"\{([^{}]+)\}")
DATE_PLACEHOLDER: Final = "дата"
MONTHS_GENITIVE: Final = (
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
)


class InvalidValuesError(ValueError):
    """
    Значения записи не подходят к полям её шаблона
    """


class InvalidTitlePatternError(ValueError):
    """
    Шаблон заголовка подставляет поле, которого нет в шаблоне или которое нельзя подставить
    """


class Valued(Protocol):
    """
    Поле или колонка с видом значения, единицей для чисел и вариантами выбора
    """

    kind: ColumnKind | FieldKind
    unit: str | None
    options: Sequence[str] | None


class ColumnSpec(Valued, Protocol):
    """
    Колонка списка с идентификатором
    """

    id: str


class FieldSpec(Valued, Protocol):
    """
    Поле шаблона: идентификатор, подпись и колонки, если поле — список
    """

    id: str
    label: str
    columns: Sequence[ColumnSpec] | None


def is_number(value: Any) -> bool:
    """
    Число, но не логическое значение
    """
    return isinstance(value, int | float) and not isinstance(value, bool)


SCALAR_CHECKS: Final[Mapping[str, Callable[[Valued, Any], bool]]] = {
    ColumnKind.NUMBER: lambda _, value: is_number(value),
    ColumnKind.TEXT: lambda _, value: isinstance(value, str),
    # Вариант сверяется точно: так он совпадёт с подписью группы в сравнениях
    ColumnKind.CHOICE: lambda valued, value: value in (valued.options or []),
}


@dataclass(frozen=True, slots=True)
class NumberLimits:
    """
    Границы чисел записи: дневник хранит счётные величины — подходы, повторы, вес, шаги, —
    поэтому отрицательных нет, а у единиц с понятным пределом граница уже

    Совпадают с границами формы записи во frontend/src/features/diary/templates.ts.
    """

    minimum: float = 0
    maximum: float = 1_000_000
    by_unit: Mapping[str, float] = MappingProxyType({"кг": 1_000})

    def upper(self, unit: str | None) -> float:
        """
        Наибольшее число для поля или колонки с этой единицей
        """
        return self.by_unit.get((unit or "").strip().casefold(), self.maximum)

    def allows(self, valued: Valued, value: Any) -> bool:
        """
        Число в границах поля; не числа проверяет вид поля, а не границы
        """
        return not is_number(value) or self.minimum <= value <= self.upper(valued.unit)

    def fits(self, field: FieldSpec, value: Any) -> bool:
        """
        Все числа значения поля в границах: у списка — в каждой ячейке каждой строки
        """
        if field.kind is not FieldKind.LIST:
            return self.allows(field, value)
        columns = {column.id: column for column in field.columns or []}
        return all(self.allows(columns[key], cell) for row in value for key, cell in row.items())


NUMBER_LIMITS: Final = NumberLimits()


def row_fits(columns: Sequence[ColumnSpec], row: Any) -> bool:
    """
    Строка списка задаёт значения только своих колонок и подходящего вида
    """
    if not isinstance(row, Mapping):
        return False
    by_id = {column.id: column for column in columns}
    return row.keys() <= by_id.keys() and all(
        SCALAR_CHECKS[by_id[key].kind](by_id[key], value) for key, value in row.items()
    )


def value_fits(field: FieldSpec, value: Any) -> bool:
    """
    Значение подходит к виду поля шаблона
    """
    if field.kind is FieldKind.LIST:
        columns = field.columns or []
        return isinstance(value, list) and all(row_fits(columns, row) for row in value)
    return SCALAR_CHECKS[field.kind](field, value)


def check_title_pattern(pattern: str | None, fields: Sequence[FieldSpec]) -> None:
    """
    Проверить, что заголовок подставляет только дату и простые поля шаблона

    Поле-список в заголовок не подставляется: у него несколько строк.
    """
    if pattern is None:
        return
    allowed = {DATE_PLACEHOLDER} | {
        field.label.casefold() for field in fields if field.kind is not FieldKind.LIST
    }
    if unknown := [
        name for name in PLACEHOLDER.findall(pattern) if name.strip().casefold() not in allowed
    ]:
        raise InvalidTitlePatternError(
            f"В заголовке нет таких полей: {', '.join(unknown)}. Можно {{дата}} и подписи полей"
        )


def format_day(day: date) -> str:
    """
    Дата словами, например «15 декабря 2026»
    """
    return f"{day.day} {MONTHS_GENITIVE[day.month - 1]} {day.year}"


def format_scalar(value: Any) -> str:
    """
    Значение поля для заголовка; целые числа без дробной части, дробные — с запятой
    """
    if is_number(value):
        return f"{value:g}".replace(".", ",")
    return str(value)


@dataclass(frozen=True, slots=True)
class TemplateRules:
    """
    Поля шаблона, по которым проверяются значения записи, и шаблон её заголовка

    Обязательное вложение не проверяется: запись сохраняется раньше своих файлов,
    поэтому правило соблюдает форма записи.
    """

    fields: Sequence[FieldSpec]
    title_pattern: str | None = None

    def title(self, entry_date: date, values: Mapping[str, Any]) -> str | None:
        """
        Собрать заголовок записи по шаблону; пустой результат означает запись без заголовка

        Подпись поля ищется без учёта регистра, незаполненное поле подставляется пустым.
        """
        if self.title_pattern is None:
            return None
        by_label = {field.label.casefold(): field.id for field in self.fields}

        def substitute(match: re.Match[str]) -> str:
            """
            Текст на месте подстановки: дата словами или значение простого поля
            """
            name = match.group(1).strip().casefold()
            if name == DATE_PLACEHOLDER:
                return format_day(entry_date)
            value = values.get(by_label.get(name, ""))
            return "" if value is None or isinstance(value, list) else format_scalar(value)

        title = " ".join(PLACEHOLDER.sub(substitute, self.title_pattern).split())
        return title[:MAX_TITLE_LENGTH] or None

    def check(self, values: Mapping[str, Any]) -> None:
        """
        Проверить, что значения заданы только для полей шаблона и подходят по виду
        """
        fields = {field.id: field for field in self.fields}
        if unknown := sorted(values.keys() - fields.keys()):
            raise InvalidValuesError(f"В шаблоне нет полей: {', '.join(unknown)}")
        if wrong := sorted(
            key for key, value in values.items() if not value_fits(fields[key], value)
        ):
            raise InvalidValuesError(f"Значение не подходит к виду поля: {', '.join(wrong)}")
        if beyond := [
            fields[key].label
            for key, value in values.items()
            if not NUMBER_LIMITS.fits(fields[key], value)
        ]:
            raise InvalidValuesError(f"Число вне допустимых границ: {', '.join(beyond)}")


def check_entry_values(rules: TemplateRules | None, values: Mapping[str, Any]) -> None:
    """
    Проверить значения записи по полям её шаблона; у обычной записи значений нет
    """
    if rules is not None:
        rules.check(values)
    elif values:
        raise InvalidValuesError("У обычной записи нет полей шаблона")
