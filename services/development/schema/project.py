"""
Описание протоколов для API
"""

from datetime import datetime
from enum import StrEnum
from pathlib import PurePosixPath, PureWindowsPath
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)
from pydantic.json_schema import SkipJsonSchema

from services.common.schemas.schema import BaseObject, CursorPagination


def validate_absolute_path(value: str) -> str:
    """
    Проверить путь на хосте без обращения к файловой системе контейнера
    """
    if not (PureWindowsPath(value).is_absolute() or PurePosixPath(value).is_absolute()):
        raise ValueError("Укажите абсолютный путь к проекту")
    return value


ProjectName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
ProjectBranch = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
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
    default_branch: ProjectBranch = "main"


class UpdateProject(BaseModel):
    """
    Контракт для изменения
    """

    # Пропуск поля сохраняет значение при PATCH, явный null отклоняется валидатором
    name: ProjectName | SkipJsonSchema[None] = Field(default_factory=lambda: None)
    local_path: ProjectPath | SkipJsonSchema[None] = Field(default_factory=lambda: None)
    description: str | None = None
    repository: str | None = None
    default_branch: ProjectBranch | SkipJsonSchema[None] = Field(default_factory=lambda: None)

    @field_validator("name", "local_path", "default_branch")
    @classmethod
    def validate_required_value(cls, value: str | None) -> str:
        """
        Проверяет значение обязательного поля проекта
        """
        if value is None:
            raise ValueError("Укажите значение или пропустите поле")
        return value


class ProjectFilter(BaseModel):
    """
    Фильтры списка проектов по имени и основной ветке
    """

    name: ProjectName | None = None
    default_branch: ProjectBranch | None = None


class ProjectSortField(StrEnum):
    """
    Поля сортировки проектов и типы их значений в курсоре
    """

    NAME = "name", str
    CREATED_AT = "created_at", AwareDatetime

    value_type: type

    def __new__(cls, field: str, value_type: type) -> "ProjectSortField":
        """
        Связать имя колонки и тип её значения
        """
        member = str.__new__(cls, field)
        member._value_ = field
        member.value_type = value_type
        return member


class ProjectSort(BaseModel):
    """
    Поле и направление сортировки списка проектов
    """

    field: ProjectSortField
    direction: Literal["asc", "desc"] = "asc"


class ReadProject(BaseObject):
    """
    Чтение проекта
    """

    model_config = ConfigDict(from_attributes=True)

    name: str
    local_path: str
    description: str | None = None
    repository: str | None = None
    default_branch: str
    created_at: datetime
    updated_at: datetime


class ProjectListQuery(ProjectFilter, CursorPagination):
    """
    Параметры списка проектов
    """

    sort_by: ProjectSortField | None = None
    direction: Literal["asc", "desc"] = "asc"


class ProjectPage(BaseModel):
    """
    Страница проектов и курсор следующей страницы
    """

    items: list[ReadProject]
    next_cursor: str | None
