"""
Поиск подстроки в текстовых колонках PostgreSQL
"""

from collections.abc import Iterable
from typing import Final

from sqlalchemy import ColumnElement, or_

LIKE_ESCAPE: Final = "\\"


def contains_pattern(text: str) -> str:
    """
    Построить шаблон ILIKE, экранировав служебные символы
    """
    escaped = text.replace(LIKE_ESCAPE, LIKE_ESCAPE * 2).replace("%", r"\%").replace("_", r"\_")
    return f"%{escaped}%"


def contains_text(columns: Iterable[ColumnElement[str]], text: str) -> ColumnElement[bool]:
    """
    Условие «хотя бы одна колонка содержит текст» без учёта регистра
    """
    pattern = contains_pattern(text)
    return or_(*(column.ilike(pattern, escape=LIKE_ESCAPE) for column in columns))
