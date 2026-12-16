"""
Сценарии управления проектами Development
"""

from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from uuid import UUID

from services.common.db.transactions import Transactions
from services.development.contracts import ProjectData, Projects
from services.development.cursor import ProjectCursor
from services.development.schema.project import (
    BitrixGroupLink,
    CreateProject,
    ProjectFilter,
    ProjectListQuery,
    ProjectSort,
    UpdateProject,
)

__all__ = ["ProjectData", "ProjectService", "ProjectSlice", "Projects"]


@dataclass(frozen=True, slots=True)
class ProjectSlice:
    """
    Проекты одной страницы и курсор продолжения
    """

    items: Sequence[ProjectData]
    next_cursor: str | None


class ProjectService[Session]:
    """
    Управление проектами и границами их транзакций
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], Projects],
    ) -> None:
        """
        Сохранить движок для открытия транзакций
        """
        self._engine = engine
        self._repository_factory = repository_factory

    @asynccontextmanager
    async def _repository(self) -> AsyncIterator[Projects]:
        """
        Открывает репозиторий в границах транзакции
        """
        async with self._engine.transaction() as session:
            yield self._repository_factory(session)

    async def create(self, record: CreateProject) -> UUID:
        """
        Сохранить проект и вернуть его UUID
        """
        async with self._repository() as repository:
            project = await repository.create(record)
            return project.id_

    async def get(self, project_id: UUID) -> ProjectData | None:
        """
        Прочитать проект по UUID
        """
        async with self._repository() as repository:
            return await repository.get(project_id)

    async def update(self, project_id: UUID, record: UpdateProject) -> bool:
        """
        Обновить проект и сообщить, существовал ли он
        """
        async with self._repository() as repository:
            return await repository.update(project_id, record) is not None

    async def replace_bitrix_groups(self, project_id: UUID, groups: list[BitrixGroupLink]) -> bool:
        """
        Заменить связи проекта с проектами Битрикс24 и сообщить, существовал ли он
        """
        async with self._repository() as repository:
            return await repository.replace_bitrix_groups(project_id, groups)

    async def delete_many(self, project_ids: list[UUID]) -> int:
        """
        Удалить существующие проекты и вернуть их количество
        """
        async with self._repository() as repository:
            return await repository.delete_many(project_ids)

    async def fetch_page(self, query: ProjectListQuery) -> ProjectSlice:
        """
        Получить страницу проектов и сформировать курсор продолжения
        """
        sort = None
        if query.sort_by is not None:
            sort = ProjectSort(field=query.sort_by, direction=query.direction)
        after = ProjectCursor.decode(query.cursor, sort) if query.cursor else None
        filters = ProjectFilter(
            name=query.name,
            default_branch=query.default_branch,
            bitrix_group_id=query.bitrix_group_id,
        )
        async with self._repository() as repository:
            projects = await repository.project_page(
                after=after,
                limit=query.limit + 1,
                filters=filters,
                sort=sort,
            )
        items = projects[: query.limit]
        next_cursor = ProjectCursor.encode(items[-1], sort) if len(projects) > query.limit else None
        return ProjectSlice(items=items, next_cursor=next_cursor)
