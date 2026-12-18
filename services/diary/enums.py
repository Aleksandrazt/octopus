"""
Перечисления дневника
"""

from enum import StrEnum
from typing import Self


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


class MediaKind(StrEnum):
    """
    Вид вложения записи: фотография или видео
    """

    PHOTO = "photo"
    VIDEO = "video"

    @classmethod
    def of(cls, content_type: str) -> Self:
        """
        Определить вид вложения по MIME-типу файла
        """
        return cls(cls.VIDEO if content_type.startswith("video/") else cls.PHOTO)
