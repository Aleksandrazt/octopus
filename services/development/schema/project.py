"""
Описание протоколов для API
"""

from datetime import datetime
from pathlib import PurePosixPath, PureWindowsPath
from typing import Annotated, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    AliasChoices,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)

from services.common.constant.enums import SortDirection
from services.common.schemas.schema import BaseObject, CursorPagination
from services.common.schemas.sorting import SortField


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

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    name: ProjectName | MISSING = MISSING
    local_path: ProjectPath | MISSING = MISSING
    description: str | None = None
    repository: str | None = None
    default_branch: ProjectBranch | MISSING = MISSING


MAX_BITRIX_GROUPS = 100


class BitrixGroupLink(BaseModel):
    """
    Проект Битрикс24, связанный с проектом-репозиторием
    """

    model_config = ConfigDict(from_attributes=True)

    id: int = Field(gt=0, validation_alias=AliasChoices("id", "group_id"))
    name: str = Field("", max_length=500, validation_alias=AliasChoices("name", "group_name"))


class ReplaceBitrixGroups(BaseModel):
    """
    Полный набор проектов Битрикс24, которые ведутся в репозитории
    """

    groups: list[BitrixGroupLink] = Field(max_length=MAX_BITRIX_GROUPS)

    @field_validator("groups")
    @classmethod
    def unique_groups(cls, groups: list[BitrixGroupLink]) -> list[BitrixGroupLink]:
        """
        Отклоняет повтор одного проекта Битрикс24 в наборе
        """
        if len({group.id for group in groups}) != len(groups):
            raise ValueError("Проект Битрикс24 указан несколько раз")
        return groups


class ProjectFilter(BaseModel):
    """
    Фильтры списка проектов по имени, основной ветке и связанному проекту Битрикс24
    """

    name: ProjectName | None = None
    default_branch: ProjectBranch | None = None
    bitrix_group_id: int | None = Field(None, gt=0)


class ProjectSortField(SortField):
    """
    Поля сортировки проектов и типы их значений в курсоре
    """

    NAME = "name", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)


class ProjectSort(BaseModel):
    """
    Поле и направление сортировки списка проектов
    """

    field: ProjectSortField
    direction: SortDirection = SortDirection.ASC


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
    bitrix_groups: list[BitrixGroupLink] = []
    created_at: datetime
    updated_at: datetime


class ProjectListQuery(ProjectFilter, CursorPagination):
    """
    Параметры списка проектов
    """

    sort_by: ProjectSortField | None = None
    direction: SortDirection = SortDirection.ASC


class ProjectPage(BaseModel):
    """
    Страница проектов и курсор следующей страницы
    """

    items: list[ReadProject]
    next_cursor: str | None


class CreatedProject(BaseModel):
    """
    Идентификатор созданного проекта
    """

    id: UUID


class DeletedProjects(BaseModel):
    """
    Количество удалённых проектов
    """

    deleted: int
