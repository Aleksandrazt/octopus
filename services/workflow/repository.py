"""
Хранение команд Workflow в открытой транзакции
"""

from enum import Enum, auto
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.schemas.task import Task
from services.workflow.models import TaskRecord


class Publication(Enum):
    """
    Наличие команды в журнале и состояние доставки
    """

    MISSING = auto()
    PENDING = auto()
    PUBLISHED = auto()


class TaskRepository:
    """
    Работает с журналом исходящих команд
    """

    def __init__(self, session: AsyncSession):
        """
        Принимает открытую сессию
        """
        self.db = session

    async def save(self, task: Task) -> bool:
        """
        Регистрирует самостоятельную команду с проверкой повторного запроса
        """
        payload = task.model_dump(mode="json")
        await self.db.execute(
            insert(TaskRecord).values(id=task.id, payload=payload).on_conflict_do_nothing()
        )
        # У ранних команд в сообщении также сохранялся статус
        command = TaskRecord.payload.delete_path(["status"])
        comparison = select(command == payload).where(TaskRecord.id == task.id)
        return (await self.db.execute(comparison)).scalar_one()

    def add_step(self, task: Task, run_id: UUID, step: str) -> None:
        """
        Записывает команду шага вместе с прогрессом запуска
        """
        self.db.add(
            TaskRecord(
                id=task.id, payload=task.model_dump(mode="json"), run_id=run_id, step_name=step
            )
        )

    async def publication(self, task_id: UUID) -> Publication:
        """
        Читает состояние доставки команды
        """
        value = await self.db.scalar(select(TaskRecord.published).where(TaskRecord.id == task_id))
        if value is None:
            return Publication.MISSING
        return Publication.PUBLISHED if value else Publication.PENDING

    async def pending(self) -> list[Task]:
        """
        Выбирает команды для идемпотентной публикации
        """
        payloads = await self.db.scalars(
            select(TaskRecord.payload)
            .where(~TaskRecord.published)
            .order_by(TaskRecord.created_at, TaskRecord.id)
            .limit(32)
        )
        return [Task.model_validate(payload) for payload in payloads]

    async def mark_published(self, task_id: UUID) -> None:
        """
        Фиксирует успешную доставку
        """
        await self.db.execute(
            update(TaskRecord).where(TaskRecord.id == task_id).values(published=True)
        )
