"""
Операции с проектами в PostgreSQL
"""

from typing import override
from uuid import UUID

from sqlalchemy import Select

from services.common.constant.enums import SortDirection
from services.common.db.repository import Repository, SortOrder
from services.common.schemas.page import PageKey
from services.development.models.project import Project
from services.development.schema.project import (
    CreateProject,
    ProjectFilter,
    ProjectSort,
    UpdateProject,
)


class ProjectRepository(Repository[Project, UUID, CreateProject, UpdateProject, ProjectFilter]):
    """
    Репозиторий проектов сервиса Development
    """

    table = Project

    async def project_page(
        self,
        *,
        after: PageKey[UUID] | None,
        limit: int,
        filters: ProjectFilter,
        sort: ProjectSort | None,
    ) -> list[Project]:
        """
        Переводит сортировку проекта в сортировку запроса
        """
        return await self.fetch_page(
            after=after, limit=limit, filters=filters, sort=self.sort_order(sort) if sort else None
        )

    def sort_order(self, sort: ProjectSort) -> SortOrder:
        """
        Выбрать колонку проекта и направление сортировки
        """
        return SortOrder(
            getattr(self.table, sort.field.value), sort.direction == SortDirection.DESC
        )

    @override
    def _apply_filters(self, statement: Select[Project], filters: ProjectFilter) -> Select[Project]:
        """
        Добавить точные совпадения по указанным полям проекта
        """
        if filters.name is not None:
            statement = statement.where(self.table.name == filters.name)
        if filters.default_branch is not None:
            statement = statement.where(self.table.default_branch == filters.default_branch)
        return statement
