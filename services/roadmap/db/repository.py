"""
Операции с планами и багами командного центра в PostgreSQL
"""

from collections.abc import Sequence
from typing import ClassVar, Final, cast
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.ordering import PositionedMixin, next_position
from services.common.db.repository import Repository
from services.roadmap.contracts import Areas, Images, Projects, RoadmapStores, TaskCount, Tasks
from services.roadmap.enums import TaskKind
from services.roadmap.models.plan import Project, ProjectArea, Task, TaskImage
from services.roadmap.schema import AreaTitle, CreateTask, ImageSlot, ProjectName, UpdateTask

POSITION: Final = "position"


def in_project(project_id: UUID | None) -> ColumnElement[bool]:
    """
    Условие принадлежности записи проекту; None — командному центру «Осьминога»
    """
    return Task.project_id.is_(None) if project_id is None else Task.project_id == project_id


class TaskRepository(Repository[Task, UUID, CreateTask, UpdateTask, BaseModel]):
    """
    Записи с порядком внутри проекта, вида и сервиса
    """

    table = Task

    @staticmethod
    def _siblings_of(entity: Task) -> ColumnElement[bool]:
        """
        Условие отбора записей того же проекта, вида и сервиса
        """
        return and_(
            in_project(entity.project_id), Task.kind == entity.kind, Task.area == entity.area
        )

    async def _ordered(self, *conditions: ColumnElement[bool]) -> list[Task]:
        """
        Записи под условиями по порядку внутри сервиса
        """
        statement = (
            select(Task)
            .where(*conditions)
            .order_by(Task.kind, Task.area, Task.position, Task.created_at)
        )
        return list(await self._session.scalars(statement))

    async def of_project(self, project_id: UUID | None) -> list[Task]:
        """
        Записи проекта или, без проекта, командного центра
        """
        return await self._ordered(in_project(project_id))

    async def open_plans(self) -> list[Task]:
        """
        Несделанные пункты планов всех проектов
        """
        return await self._ordered(
            Task.project_id.is_not(None), Task.kind == TaskKind.PLAN, Task.done.is_(False)
        )

    async def project_counts(self) -> list[TaskCount]:
        """
        Число всех и сделанных записей по проектам и видам
        """
        statement = (
            select(
                Task.project_id,
                Task.kind,
                func.count().label("total"),
                func.count().filter(Task.done).label("done"),
            )
            .where(Task.project_id.is_not(None))
            .group_by(Task.project_id, Task.kind)
        )
        return cast(list[TaskCount], list(await self._session.execute(statement)))

    async def move_area(self, project_id: UUID, source: str, target: str) -> None:
        """
        Перенести записи части в конец другой, сохранив их порядок
        """
        for entity in await self._ordered(in_project(project_id), Task.area == source):
            entity.area = target
            await self._place(entity, None)
        await self._session.flush()

    async def create(self, record: CreateTask) -> Task:
        """
        Добавить запись в конец своего сервиса или на position
        """
        values = record.model_dump(exclude={POSITION})
        entity = Task(**values, position=0)
        self._session.add(entity)
        await self._session.flush()
        index = record.position if POSITION in record.model_fields_set else None
        await self._place(entity, index)
        await self._session.flush()
        return entity

    async def update(self, record_id: UUID, record: UpdateTask) -> Task | None:
        """
        Изменить поля; при смене сервиса или position поставить запись на новое место
        """
        entity = await self._locked(record_id)
        if entity is None:
            return None
        values = record.model_dump(exclude_unset=True)
        index = values.pop(POSITION, None)
        moved = values.get("area", entity.area) != entity.area
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None or moved:
            await self._place(entity, index)
        await self._session.flush()
        return entity

    async def _place(self, entity: Task, index: int | None) -> None:
        """
        Вставить запись среди соседей на index или в конец и пронумеровать их подряд
        """
        statement = (
            select(Task)
            .where(self._siblings_of(entity), Task.id_ != entity.id_)
            .order_by(Task.position, Task.created_at)
            .with_for_update()
        )
        siblings = list(await self._session.scalars(statement))
        siblings.insert(len(siblings) if index is None else min(index, len(siblings)), entity)
        for position, sibling in enumerate(siblings):
            if sibling.position != position:
                sibling.position = position

    async def delete(self, record_id: UUID) -> bool:
        """
        Удалить запись; дырка в нумерации порядку не мешает
        """
        return await self.delete_many([record_id]) > 0

    async def locked(self, record_id: UUID) -> bool:
        """
        Заблокировать запись до конца транзакции; False — записи нет
        """
        return await self._locked(record_id) is not None

    async def lock_project(self, project_id: UUID) -> None:
        """
        Заблокировать все записи проекта до конца транзакции
        """
        statement = select(Task.id_).where(in_project(project_id)).with_for_update()
        await self._session.execute(statement)

    async def _locked(self, record_id: UUID) -> Task | None:
        """
        Запись под блокировкой со значениями из базы, даже если её уже читали в транзакции

        Без перечитывания правка сравнилась бы с устаревшими полями и могла потеряться.
        """
        return await self._session.get(
            Task, record_id, with_for_update=True, populate_existing=True
        )


class ImageRepository(Repository[TaskImage, UUID, ImageSlot, BaseModel, BaseModel]):
    """
    Скриншоты записей в порядке добавления
    """

    table = TaskImage

    async def of_project(self, project_id: UUID | None) -> list[TaskImage]:
        """
        Скриншоты записей проекта по записям и порядку
        """
        statement = (
            select(TaskImage)
            .join(Task, Task.id_ == TaskImage.task_id)
            .where(in_project(project_id))
            .order_by(TaskImage.task_id, TaskImage.position, TaskImage.created_at)
        )
        return list(await self._session.scalars(statement))

    async def of_task(self, task_id: UUID) -> Sequence[TaskImage]:
        """
        Скриншоты одной записи по порядку
        """
        statement = (
            select(TaskImage)
            .where(TaskImage.task_id == task_id)
            .order_by(TaskImage.position, TaskImage.created_at)
        )
        return list(await self._session.scalars(statement))

    async def next_position(self, task_id: UUID) -> int:
        """
        Место после последнего скриншота записи: удалённые не освобождают занятые места
        """
        last = select(func.max(TaskImage.position)).where(TaskImage.task_id == task_id)
        return await next_position(self._session, last)

    async def delete(self, image_id: UUID) -> bool:
        """
        Удалить скриншот
        """
        return await self.delete_many([image_id]) > 0


class ProjectRepository(Repository[Project, UUID, ProjectName, ProjectName, BaseModel]):
    """
    Проекты в порядке создания
    """

    table = Project

    async def all(self) -> list[Project]:
        """
        Все проекты
        """
        statement = select(Project).order_by(Project.created_at, Project.id_)
        return list(await self._session.scalars(statement))


class AreaRepository(
    PositionedMixin, Repository[ProjectArea, UUID, AreaTitle, AreaTitle, BaseModel]
):
    """
    Свои части проектов по порядку
    """

    table = ProjectArea
    owner: ClassVar[str] = "project_id"
    owner_key = Project.id_

    async def all(self) -> list[ProjectArea]:
        """
        Части всех проектов по порядку внутри проекта
        """
        statement = select(ProjectArea).order_by(
            ProjectArea.project_id, ProjectArea.position, ProjectArea.created_at
        )
        return list(await self._session.scalars(statement))

    async def of_project(self, project_id: UUID) -> list[ProjectArea]:
        """
        Части одного проекта по порядку
        """
        return list(await self._session.scalars(self._siblings(project_id)))

    async def append(self, project_id: UUID, title: str) -> ProjectArea:
        """
        Добавить часть в конец списка
        """
        entity = ProjectArea(
            project_id=project_id, title=title, position=await self.next_position(project_id)
        )
        self._session.add(entity)
        await self._session.flush()
        return entity


def roadmap_stores(session: AsyncSession) -> RoadmapStores:
    """
    Собрать хранилища командного центра одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    return RoadmapStores(
        tasks=cast(Tasks, TaskRepository(session)),
        images=cast(Images, ImageRepository(session)),
        projects=cast(Projects, ProjectRepository(session)),
        areas=cast(Areas, AreaRepository(session)),
    )
