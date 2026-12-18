"""
Контракты API папок записей
"""

from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, StringConstraints

from services.notes.models.note import FOLDER_NAME_LENGTH

FolderName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=FOLDER_NAME_LENGTH)
]


class CreateFolder(BaseModel):
    """
    Контракт создания папки
    """

    name: FolderName


class UpdateFolder(BaseModel):
    """
    Контракт переименования папки
    """

    name: FolderName


class FolderFilter(BaseModel):
    """
    Фильтры папок: пока не нужны, контракт общего репозитория требует модель
    """


class InboxUsage(BaseModel):
    """
    Сколько записей без архива ждут разбора во «Входящих»
    """

    count: int


class FolderUsage(BaseModel):
    """
    Папка и число записей в ней без архива
    """

    id_: UUID
    name: str
    count: int
