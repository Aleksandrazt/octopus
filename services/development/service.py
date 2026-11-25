"""
Сценарии управления проектами Development
"""

from collections.abc import Callable, Sequence
from contextlib import AbstractAsyncContextManager
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.common.schemas.page import PageKey
from services.development.cursor import ProjectCursor
from services.development.schema.project import (
    CreateProject,
    ProjectFilter,
    ProjectListQuery,
    ProjectPage,
    ProjectSort,
    ReadProject,
    UpdateProject,
)


class Transactions[Session](Protocol):
    """
    Источник транзакций для сервиса проектов
    """

    def transaction(self) -> AbstractAsyncContextManager[Session]:
        """
        Открывает транзакцию
        """
        ...


class ProjectData(Protocol):
    """
    Поля проекта для формирования ответа независимо от способа хранения
    """

    id_: UUID
    name: str
    local_path: str
    description: str | None
    repository: str | None
    default_branch: str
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

    async def create(self, record: CreateProject) -> UUID:
        """
        Сохранить проект и вернуть его UUID
        """
        async with self._engine.transaction() as session:
            project = await self._repository_factory(session).create(record)
            return project.id_

    async def get(self, project_id: UUID) -> ReadProject | None:
        """
        Прочитать проект по UUID
        """
        async with self._engine.transaction() as session:
            project = await self._repository_factory(session).get(project_id)
            return ReadProject.model_validate(project) if project is not None else None

    async def update(self, project_id: UUID, record: UpdateProject) -> bool:
        """
        Обновить проект и сообщить, существовал ли он
        """
        async with self._engine.transaction() as session:
            return await self._repository_factory(session).update(project_id, record) is not None

    async def delete_many(self, project_ids: list[UUID]) -> int:
        """
        Удалить существующие проекты и вернуть их количество
        """
        async with self._engine.transaction() as session:
            return await self._repository_factory(session).delete_many(project_ids)

    async def fetch_page(self, query: ProjectListQuery) -> ProjectPage:
        """
        Получить страницу проектов и сформировать курсор продолжения
        """
        sort = None
        if query.sort_by is not None:
            sort = ProjectSort(field=query.sort_by, direction=query.direction)
        after = ProjectCursor.decode(query.cursor, sort) if query.cursor else None
        filters = ProjectFilter(name=query.name, default_branch=query.default_branch)
        async with self._engine.transaction() as session:
            repository = self._repository_factory(session)
            projects = await repository.project_page(
                after=after,
                limit=query.limit + 1,
                filters=filters,
                sort=sort,
            )
            items = [ReadProject.model_validate(project) for project in projects[: query.limit]]
        next_cursor = ProjectCursor.encode(items[-1], sort) if len(projects) > query.limit else None
        return ProjectPage(items=items, next_cursor=next_cursor)
