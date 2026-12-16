"""
Контракты шаблонов особых записей дневника
"""

import re
from collections.abc import Callable, Mapping
from datetime import date, datetime
from enum import StrEnum
from typing import Annotated, Any, Final, Protocol, Self
from uuid import UUID, uuid4

from pydantic import (
    MISSING,
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from services.common.schemas.schema import BaseObject

MAX_TEMPLATE_FIELDS: Final = 30
MAX_LIST_COLUMNS: Final = 10
MAX_LIST_ROWS: Final = 50
MAX_TEXT_VALUE: Final = 2000
FIELD_ID_LENGTH: Final = 12
MAX_TITLE_LENGTH: Final = 200
MAX_CHOICE_OPTIONS: Final = 20

TemplateName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
FieldLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
FieldUnit = Annotated[str, StringConstraints(strip_whitespace=True, max_length=20)]
FieldId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,40}$")]
TextValue = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_TEXT_VALUE)]
OptionLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
TitlePattern = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TITLE_LENGTH)
]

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


class ColumnKind(StrEnum):
    """
    Вид значения колонки списка и простого поля шаблона: число, текст или выбор варианта
    """

    NUMBER = "number"
    TEXT = "text"
    CHOICE = "choice"


class FieldKind(StrEnum):
    """
    Вид значения поля шаблона: число, текст, выбор варианта или список строк с колонками
    """

    NUMBER = "number"
    TEXT = "text"
    CHOICE = "choice"
    LIST = "list"


class RequiredMedia(StrEnum):
    """
    Вложение, без которого запись по шаблону не имеет смысла, например видео танца
    """

    PHOTO = "photo"
    VIDEO = "video"


class TemplateDisplay(StrEnum):
    """
    Вид показа записи: обычная карточка или цитата с автором
    """

    DEFAULT = "default"
    QUOTE = "quote"


def new_field_id() -> str:
    """
    Короткий идентификатор нового поля; подпись поля можно менять, а он остаётся
    """
    return uuid4().hex[:FIELD_ID_LENGTH]


def distinct_options(options: list[str]) -> list[str]:
    """
    Проверить, что варианты выбора не повторяются без учёта регистра
    """
    if len({option.casefold() for option in options}) != len(options):
        raise ValueError("Варианты выбора повторяются")
    return options


ChoiceOptions = Annotated[
    list[OptionLabel],
    Field(min_length=1, max_length=MAX_CHOICE_OPTIONS),
    AfterValidator(distinct_options),
]


class Valued(BaseModel):
    """
    Поле или колонка с видом значения; у выбора есть варианты, например группы мышц
    """

    kind: ColumnKind | FieldKind
    options: ChoiceOptions | None = None

    @model_validator(mode="after")
    def options_only_for_choice(self) -> Self:
        """
        Потребовать варианты у выбора и не допустить их у других видов
        """
        if (self.kind == ColumnKind.CHOICE) != (self.options is not None):
            raise ValueError("Варианты задаются только у выбора, и у него они обязательны")
        return self


class ColumnField(Valued):
    """
    Колонка списка: подпись, вид значения, единица для чисел и варианты для выбора
    """

    id: FieldId = Field(default_factory=new_field_id)
    label: FieldLabel
    kind: ColumnKind = ColumnKind.NUMBER
    unit: FieldUnit | None = None


class Labeled(Protocol):
    """
    Поле или колонка с идентификатором и подписью
    """

    id: str
    label: str


def distinct_fields[FieldT: Labeled](fields: list[FieldT]) -> list[FieldT]:
    """
    Проверить, что идентификаторы и подписи полей не повторяются
    """
    ids = [field.id for field in fields]
    labels = [field.label.casefold() for field in fields]
    if len(set(ids)) != len(ids):
        raise ValueError("Идентификаторы полей шаблона повторяются")
    if len(set(labels)) != len(labels):
        raise ValueError("Подписи полей шаблона повторяются")
    return fields


ListColumns = Annotated[
    list[ColumnField],
    Field(min_length=1, max_length=MAX_LIST_COLUMNS),
    AfterValidator(distinct_fields),
]


# Значение поля в записи: число, текст или строки списка со значениями колонок
ScalarValue = float | TextValue
ListRow = dict[FieldId, ScalarValue]
ListValue = Annotated[list[ListRow], Field(max_length=MAX_LIST_ROWS)]
FieldValue = ScalarValue | ListValue
FieldValues = dict[FieldId, FieldValue]


class TemplateField(Valued):
    """
    Поле шаблона; у списка есть колонки, например упражнение, подходы, повторы и вес

    У списка могут быть колонка-выбор, по которой строки делятся на группы (группа
    мышц), и план — строки, которые подставляются в новую запись, например программа
    тренировки.
    """

    id: FieldId = Field(default_factory=new_field_id)
    label: FieldLabel
    kind: FieldKind = FieldKind.NUMBER
    unit: FieldUnit | None = None
    columns: ListColumns | None = None
    group_by: FieldId | None = None
    preset: ListValue | None = None

    @model_validator(mode="after")
    def columns_only_for_list(self) -> Self:
        """
        Потребовать колонки у списка и не допустить их, группировки и плана у простого поля
        """
        if (self.kind is FieldKind.LIST) != (self.columns is not None):
            raise ValueError("Колонки задаются только у поля-списка, и у него они обязательны")
        if self.columns is None and (self.group_by is not None or self.preset is not None):
            raise ValueError("Группировка и план задаются только у поля-списка")
        return self

    @model_validator(mode="after")
    def group_by_choice(self) -> Self:
        """
        Группировать строки можно только по колонке-выбору этого списка
        """
        choices = {column.id for column in self.columns or [] if column.kind is ColumnKind.CHOICE}
        if self.group_by is not None and self.group_by not in choices:
            raise ValueError("Группировать строки можно только по колонке-выбору этого списка")
        return self

    @model_validator(mode="after")
    def preset_fits(self) -> Self:
        """
        Строки плана задают значения только колонок списка и подходящего вида
        """
        if self.preset is not None and not value_fits(self, self.preset):
            raise ValueError("Строки плана не подходят к колонкам списка")
        return self


TemplateFields = Annotated[
    list[TemplateField],
    Field(min_length=1, max_length=MAX_TEMPLATE_FIELDS),
    AfterValidator(distinct_fields),
]


class CreateTemplate(BaseModel):
    """
    Контракт создания шаблона
    """

    name: TemplateName
    fields: TemplateFields
    # Записи прогресса вроде фото фигуры и веса обычно не нужны среди воспоминаний
    show_in_memories: bool = False
    required_media: RequiredMedia | None = None
    display: TemplateDisplay = TemplateDisplay.DEFAULT
    # Заголовок собирается из даты и полей, например «Замер от {дата}»; без него вводится вручную
    title_pattern: TitlePattern | None = None
    # Тип записи, которую нужно заполнить на следующий день, например крепатура после тренировки
    follow_up_template_id: UUID | None = None

    @model_validator(mode="after")
    def title_uses_fields(self) -> Self:
        """
        Потребовать, чтобы заголовок подставлял только дату и простые поля шаблона
        """
        check_title_pattern(self.title_pattern, self.fields)
        return self


class UpdateTemplate(BaseModel):
    """
    Контракт изменения шаблона; пропущенные поля сохраняют значения
    """

    name: TemplateName | MISSING = MISSING
    fields: TemplateFields | MISSING = MISSING
    show_in_memories: bool | MISSING = MISSING
    required_media: RequiredMedia | None | MISSING = MISSING
    display: TemplateDisplay | MISSING = MISSING
    title_pattern: TitlePattern | None | MISSING = MISSING
    follow_up_template_id: UUID | None | MISSING = MISSING


class ReadTemplate(BaseObject):
    """
    Шаблон особой записи
    """

    model_config = ConfigDict(from_attributes=True)

    name: str
    fields: list[TemplateField]
    show_in_memories: bool
    required_media: RequiredMedia | None
    display: TemplateDisplay
    title_pattern: str | None
    follow_up_template_id: UUID | None
    created_at: datetime
    updated_at: datetime


class InvalidValuesError(ValueError):
    """
    Значения записи не подходят к полям её шаблона
    """


class InvalidTitlePatternError(ValueError):
    """
    Шаблон заголовка подставляет поле, которого нет в шаблоне или которое нельзя подставить
    """


def check_title_pattern(pattern: str | None, fields: list[TemplateField]) -> None:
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


def row_fits(columns: list[ColumnField], row: Any) -> bool:
    """
    Строка списка задаёт значения только своих колонок и подходящего вида
    """
    if not isinstance(row, Mapping):
        return False
    by_id = {column.id: column for column in columns}
    return row.keys() <= by_id.keys() and all(
        SCALAR_CHECKS[by_id[key].kind](by_id[key], value) for key, value in row.items()
    )


def value_fits(field: "TemplateField", value: Any) -> bool:
    """
    Значение подходит к виду поля шаблона
    """
    if field.kind is FieldKind.LIST:
        columns = field.columns or []
        return isinstance(value, list) and all(row_fits(columns, row) for row in value)
    return SCALAR_CHECKS[field.kind](field, value)


class TemplateRules(BaseModel):
    """
    Поля шаблона, по которым проверяются значения записи

    Обязательное вложение не проверяется: запись сохраняется раньше своих файлов,
    поэтому правило соблюдает форма записи.
    """

    fields: list[TemplateField]
    title_pattern: str | None = None

    @classmethod
    def of(cls, stored_fields: Any, title_pattern: str | None = None) -> Self:
        """
        Прочитать поля и шаблон заголовка из хранилища
        """
        return cls(fields=stored_fields, title_pattern=title_pattern)

    def title(self, entry_date: date, values: Mapping[str, Any]) -> str | None:
        """
        Собрать заголовок записи по шаблону; пустой результат означает запись без заголовка

        Подпись поля ищется без учёта регистра, незаполненное поле подставляется пустым.
        """
        if self.title_pattern is None:
            return None
        by_label = {field.label.casefold(): field.id for field in self.fields}

        def substitute(match: re.Match[str]) -> str:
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
