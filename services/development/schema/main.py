"""
Описание протоколов для API
"""

from datetime import datetime
from pathlib import PurePosixPath, PureWindowsPath
from typing import Annotated

from pydantic import AfterValidator, BaseModel, StringConstraints

from services.common.constant.shema import BaseObject


def validate_absolute_path(value: str) -> str:
    """Проверить путь на хосте без обращения к файловой системе контейнера."""
    if not (PureWindowsPath(value).is_absolute() or PurePosixPath(value).is_absolute()):
        raise ValueError("Укажите абсолютный путь к проекту")
    return value


ProjectName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
ProjectPath = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1),
    AfterValidator(validate_absolute_path),
]


class CreateProject(BaseModel):
    """
    Контракт для создания
    """

    name: ProjectName
    local_path: ProjectPath
    description: str | None = None
    repository: str | None = None


class UpdateProject(BaseModel):
    """
    Контракт для изменения
    """

    name: ProjectName | None = None
    local_path: ProjectPath | None = None
    description: str | None = None
    repository: str | None = None


class ReadProject(BaseObject):
    """
    Чтение проекта
    """

    name: str
    local_path: str
    description: str | None = None
    repository: str | None = None
    created_at: datetime
    updated_at: datetime
