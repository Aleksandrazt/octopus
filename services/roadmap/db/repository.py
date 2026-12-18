"""
Операции с планами и багами командного центра в PostgreSQL
"""

from collections.abc import Sequence
from typing import Final, cast
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import ColumnElement, and_, delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.repository import Repository
from services.roadmap.contracts import Images, RoadmapStores, Tasks
from services.roadmap.models.plan import Task, TaskImage
from services.roadmap.schema import CreateTask, UpdateTask

POSITION: Final = "position"


class TaskRepository(Repository[Task, UUID, CreateTask, UpdateTask, BaseModel]):
    """
    Записи с порядком внутри пары «вид и сервис»
    """

    table = Task

    @staticmethod
    def _siblings_of(kind: str, area: str) -> ColumnElement[bool]:
        """
        Условие отбора записей того же вида и сервиса
        """
        return and_(Task.kind == kind, Task.area == area)

    async def all(self) -> list[Task]:
        """
        Все записи по порядку внутри сервиса
        """
        statement = select(Task).order_by(Task.kind, Task.area, Task.position, Task.created_at)
        return list(await self._session.scalars(statement))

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
        entity = await self._session.get(Task, record_id, with_for_update=True)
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
            .where(self._siblings_of(entity.kind, entity.area), Task.id_ != entity.id_)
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
        return await self._session.get(Task, record_id, with_for_update=True) is not None


class ImageRepository:
    """
    Скриншоты записей в порядке добавления
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Запомнить сессию транзакции
        """
        self._session = session

    async def all(self) -> list[TaskImage]:
        """
        Все скриншоты по записям и порядку
        """
        statement = select(TaskImage).order_by(TaskImage.task_id, TaskImage.position)
        return list(await self._session.scalars(statement))

    async def get(self, image_id: UUID) -> TaskImage | None:
        """
        Скриншот по id
        """
        return await self._session.get(TaskImage, image_id)

    async def of_task(self, task_id: UUID) -> Sequence[TaskImage]:
        """
        Скриншоты одной записи по порядку
        """
        statement = (
            select(TaskImage).where(TaskImage.task_id == task_id).order_by(TaskImage.position)
        )
        return list(await self._session.scalars(statement))

    async def add(
        self, image_id: UUID, task_id: UUID, content_type: str, size: int, position: int
    ) -> None:
        """
        Записать скриншот
        """
        self._session.add(
            TaskImage(
                id_=image_id,
                task_id=task_id,
                content_type=content_type,
                size=size,
                position=position,
            )
        )
        await self._session.flush()

    async def delete(self, image_id: UUID) -> bool:
        """
        Удалить скриншот
        """
        result = await self._session.execute(
            delete(TaskImage).where(TaskImage.id_ == image_id).returning(TaskImage.id_)
        )
        return result.scalar_one_or_none() is not None


def roadmap_stores(session: AsyncSession) -> RoadmapStores:
    """
    Собрать хранилища командного центра одной транзакции
    """
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах.
    return RoadmapStores(
        tasks=cast(Tasks, TaskRepository(session)), images=cast(Images, ImageRepository(session))
    )
