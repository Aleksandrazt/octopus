"""
Сценарии управления проектами Development
"""

from uuid import UUID

from services.common.crud import CrudService
from services.development.contracts import ProjectData, Projects
from services.development.schema.project import (
    BitrixGroupLink,
    CreateProject,
    ProjectFilter,
    UpdateProject,
)

__all__ = ["ProjectData", "ProjectService", "Projects"]


class ProjectService[Session](
    CrudService[Session, ProjectData, CreateProject, UpdateProject, ProjectFilter, Projects]
):
    """
    Управление проектами и их связями с проектами Битрикс24
    """

    async def replace_bitrix_groups(self, project_id: UUID, groups: list[BitrixGroupLink]) -> bool:
        """
        Заменить связи проекта с проектами Битрикс24 и сообщить, существовал ли он
        """
        async with self._repository() as repository:
            return await repository.replace_bitrix_groups(project_id, groups)
