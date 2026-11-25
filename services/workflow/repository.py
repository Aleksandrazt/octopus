"""
Хранение запусков и исходящих команд Workflow
"""

from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert

from services.common.db.engine import DatabaseEngine
from services.common.schemas.task import Task
from services.workflow.models import Run


class RunRepository:
    """
    Выполняет операции с запусками через пул PostgreSQL
    """

    def __init__(self, engine: DatabaseEngine):
        """
        Сохраняет пул транзакций
        """
        self.engine = engine

    async def save(self, task: Task) -> bool:
        """
        Атомарно регистрирует запуск и проверяет повтор по UUID
        """
        async with self.engine.transaction() as db:
            await db.execute(
                insert(Run)
                .values(id=task.id, payload=task.model_dump(mode="json"))
                .on_conflict_do_nothing(index_elements=[Run.id])
            )
            stored = (await db.scalars(select(Run.payload).where(Run.id == task.id))).one()
            return Task.model_validate(stored) == task

    async def published(self, task_id: UUID) -> bool | None:
        """
        Читает признак доставки сохранённой команды
        """
        async with self.engine.transaction() as db:
            return await db.scalar(select(Run.published).where(Run.id == task_id))

    async def deliver(self, enqueue) -> None:
        """
        Блокирует исходящие команды до успешной публикации
        """
        async with self.engine.transaction() as db:
            pending = (
                select(Run.payload)
                .where(~Run.published)
                .order_by(Run.created_at)
                .limit(32)
                .with_for_update(skip_locked=True)
            )
            for payload in await db.scalars(pending):
                task = Task.model_validate(payload)
                await enqueue(task)
                await db.execute(update(Run).where(Run.id == task.id).values(published=True))
