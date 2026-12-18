"""
Операции с проектами в PostgreSQL
"""

from typing import override
from uuid import UUID

from sqlalchemy import Select, delete, func, insert, select, update

from services.common.db.repository import Repository
from services.development.models.project import Project, ProjectBitrixGroup
from services.development.schema.project import (
    BitrixGroupLink,
    CreateProject,
    ProjectFilter,
    UpdateProject,
)


class ProjectRepository(Repository[Project, UUID, CreateProject, UpdateProject, ProjectFilter]):
    """
    Репозиторий проектов сервиса Development
    """

    table = Project

    async def replace_bitrix_groups(self, project_id: UUID, groups: list[BitrixGroupLink]) -> bool:
        """
        Заменяет связи проекта с проектами Битрикс24 под блокировкой строки проекта
        """
        locked = await self._session.scalar(
            select(Project.id_).where(Project.id_ == project_id).with_for_update()
        )
        if locked is None:
            return False
        # Связи входят в карточку проекта, поэтому меняют и время её изменения
        await self._session.execute(
            update(Project).where(Project.id_ == project_id).values(updated_at=func.now())
        )
        await self._session.execute(
            delete(ProjectBitrixGroup).where(ProjectBitrixGroup.project_id == project_id)
        )
        if groups:
            await self._session.execute(
                insert(ProjectBitrixGroup),
                [
                    {"project_id": project_id, "group_id": group.id, "group_name": group.name}
                    for group in groups
                ],
            )
        # Связи уже загруженного проекта перечитываются при следующем обращении
        self._session.expire_all()
        return True

    @override
    def _apply_filters(self, statement: Select[Project], filters: ProjectFilter) -> Select[Project]:
        """
        Добавить точные совпадения по указанным полям проекта
        """
        if filters.name is not None:
            statement = statement.where(self.table.name == filters.name)
        if filters.default_branch is not None:
            statement = statement.where(self.table.default_branch == filters.default_branch)
        if filters.bitrix_group_id is not None:
            linked = select(ProjectBitrixGroup.project_id).where(
                ProjectBitrixGroup.group_id == filters.bitrix_group_id
            )
            statement = statement.where(self.table.id_.in_(linked))
        return statement
