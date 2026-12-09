"""
Разбор файлов окружения и сверка .env с шаблоном
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Final

KEY_PATTERN: Final = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]*")
EXPORT_PREFIX: Final = "export "
COMMENT_PREFIX: Final = "#"
INLINE_COMMENT: Final = " #"
QUOTES: Final = ("'", '"')
SAFE_VALUE: Final = re.compile(r"[A-Za-z0-9_./:@,+=-]*")
FORBIDDEN_VALUE_CHARS: Final = frozenset("\r\n\0")
SINGLE_QUOTE: Final = "'"


class EnvValueError(ValueError):
    """
    Значение нельзя записать в .env без потери смысла
    """


@dataclass(frozen=True, slots=True)
class EnvEntry:
    """
    Переменная из файла окружения с комментарием над ней
    """

    key: str
    value: str
    comment: str = ""


@dataclass(frozen=True, slots=True)
class MissingVariable:
    """
    Переменная шаблона, которой нет в .env
    """

    key: str
    example: str
    comment: str

    def snippet(self) -> str:
        """
        Строки для вставки в .env вместе с пояснением из шаблона
        """
        comments = [f"# {line}" for line in self.comment.splitlines()]
        return "\n".join([*comments, f"{self.key}={self.example}"])


@dataclass(frozen=True, slots=True)
class EnvComparison:
    """
    Расхождения .env с шаблоном без значений самого .env
    """

    missing: list[MissingVariable] = field(default_factory=list)
    empty: list[str] = field(default_factory=list)
    extra: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        """
        Сообщает, что в .env есть все переменные шаблона
        """
        return not self.missing and not self.empty

    def snippet(self) -> str:
        """
        Готовый фрагмент с недостающими переменными для дописывания в .env
        """
        return "\n\n".join(variable.snippet() for variable in self.missing)


@dataclass(frozen=True, slots=True)
class EnvUpdate:
    """
    Новый текст .env и ключи, заменённые на месте или дописанные в конец
    """

    text: str
    updated: list[str]
    added: list[str]


def parse_env(text: str) -> dict[str, EnvEntry]:
    """
    Разобрать файл окружения: последнее значение ключа побеждает, как в Compose и dotenv
    """
    return {entry.key: entry for entry in _entries(text)}


def compare_env(template: dict[str, EnvEntry], env: dict[str, EnvEntry]) -> EnvComparison:
    """
    Найти недостающие, незаполненные и лишние переменные .env относительно шаблона
    """
    return EnvComparison(
        missing=[
            MissingVariable(entry.key, entry.value, entry.comment)
            for key, entry in template.items()
            if key not in env
        ],
        empty=[key for key, entry in template.items() if key in env and _unfilled(entry, env)],
        extra=[key for key in env if key not in template],
    )


def set_values(text: str, values: dict[str, str], template: dict[str, EnvEntry]) -> EnvUpdate:
    """
    Задать значения: последняя строка ключа заменяется, отсутствующий ключ дописывается
    с комментарием из шаблона, остальные строки и комментарии сохраняются
    """
    newline = "\r\n" if "\r\n" in text else "\n"
    lines = text.splitlines()
    positions = {key: index for index, line in enumerate(lines) if (key := _line_key(line))}
    updated, added = [], []
    for key, value in values.items():
        line = f"{key}={render_value(value)}"
        if (index := positions.get(key)) is not None:
            prefix = EXPORT_PREFIX if lines[index].lstrip().startswith(EXPORT_PREFIX) else ""
            lines[index] = prefix + line
            updated.append(key)
            continue
        if lines and lines[-1].strip():
            lines.append("")
        lines.extend(f"# {comment}" for comment in template[key].comment.splitlines())
        lines.append(line)
        added.append(key)
    return EnvUpdate(newline.join(lines) + newline, updated, added)


def render_value(value: str) -> str:
    """
    Записать значение так, чтобы Compose и dotenv прочитали его без изменений

    Одинарные кавычки отключают подстановку `$` и экранирование, поэтому значение с
    одинарной кавычкой однозначно не записать.
    """
    if FORBIDDEN_VALUE_CHARS.intersection(value):
        raise EnvValueError("Значение должно быть одной строкой")
    if SAFE_VALUE.fullmatch(value):
        return value
    if SINGLE_QUOTE in value:
        raise EnvValueError("Значение с одинарной кавычкой задай в .env вручную")
    return f"{SINGLE_QUOTE}{value}{SINGLE_QUOTE}"


def _unfilled(template_entry: EnvEntry, env: dict[str, EnvEntry]) -> bool:
    """
    Значение пусто в .env, хотя шаблон предлагает непустое
    """
    return bool(template_entry.value) and not env[template_entry.key].value


def _entries(text: str) -> Iterator[EnvEntry]:
    """
    Перебрать переменные, накапливая комментарии непосредственно над ними
    """
    comments: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            comments = []
            continue
        if line.startswith(COMMENT_PREFIX):
            comments.append(line.removeprefix(COMMENT_PREFIX).strip())
            continue
        if key := _line_key(line):
            value = line.removeprefix(EXPORT_PREFIX).partition("=")[2]
            yield EnvEntry(key, _value(value.strip()), "\n".join(comments))
        comments = []


def _line_key(line: str) -> str | None:
    """
    Имя переменной в строке присваивания или None для комментария и мусора
    """
    stripped = line.strip()
    if stripped.startswith(COMMENT_PREFIX):
        return None
    key, separator, _ = stripped.removeprefix(EXPORT_PREFIX).partition("=")
    key = key.strip()
    return key if separator and KEY_PATTERN.fullmatch(key) else None


def _value(raw: str) -> str:
    """
    Снять кавычки или отрезать комментарий в конце строки
    """
    if len(raw) >= 2 and raw[0] in QUOTES and raw[-1] == raw[0]:
        return raw[1:-1]
    return raw.partition(INLINE_COMMENT)[0].strip()
