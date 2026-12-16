"""
Контракты хранения проектов, нужные сценариям Development
"""

from collections.abc import Sequence
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.common.schemas.page import PageKey
from services.development.schema.project import (
    BitrixGroupLink,
    CreateProject,
    ProjectFilter,
    ProjectSort,
    UpdateProject,
)


class BitrixGroupData(Protocol):
    """
    Связь проекта с проектом Битрикс24 независимо от способа хранения
    """

    group_id: int
    group_name: str


class ProjectData(Protocol):
    """
    Поля проекта независимо от способа хранения
    """

    id_: UUID
    name: str
    local_path: str
    description: str | None
    repository: str | None
    default_branch: str
    bitrix_groups: Sequence[BitrixGroupData]
    created_at: datetime
    updated_at: datetime


class Projects(Protocol):
    """
    Операции хранения для сценариев Development
    """

    async def create(self, record: CreateProject) -> ProjectData:
        """
        Создаёт проект
        """
        ...

    async def get(self, record_id: UUID) -> ProjectData | None:
        """
        Читает проект
        """
        ...

    async def update(self, record_id: UUID, record: UpdateProject) -> ProjectData | None:
        """
        Обновляет проект
        """
        ...

    async def replace_bitrix_groups(self, project_id: UUID, groups: list[BitrixGroupLink]) -> bool:
        """
        Заменяет связи проекта с проектами Битрикс24 и сообщает, найден ли проект
        """
        ...

    async def delete_many(self, record_ids: list[UUID]) -> int:
        """
        Удаляет проекты и возвращает количество
        """
        ...

    async def project_page(
        self,
        *,
        after: PageKey[UUID] | None,
        limit: int,
        filters: ProjectFilter,
        sort: ProjectSort | None,
    ) -> Sequence[ProjectData]:
        """
        Читает страницу по заданным критериям
        """
        ...
