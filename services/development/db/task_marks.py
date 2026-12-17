"""
Отметки очерёдности задач в PostgreSQL
"""

from collections.abc import Sequence

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.development.enums import TaskQueue
from services.development.models.project import TaskMark


class TaskMarkRepository:
    """
    Репозиторий отметок: одна строка на задачу, запись идемпотентна
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Сохранить сессию транзакции
        """
        self._session = session

    async def all(self) -> Sequence[TaskMark]:
        """
        Читает отметки по номеру задачи
        """
        return (await self._session.scalars(select(TaskMark).order_by(TaskMark.task_id))).all()

    async def put(self, task_id: int, queue: TaskQueue) -> None:
        """
        Вставляет отметку или заменяет её; одновременные запросы не конфликтуют
        """
        statement = insert(TaskMark).values(task_id=task_id, queue=queue)
        await self._session.execute(
            statement.on_conflict_do_update(
                index_elements=[TaskMark.task_id],
                set_={"queue": statement.excluded.queue, "updated_at": func.now()},
                # Та же отметка не сдвигает время изменения
                where=TaskMark.queue != statement.excluded.queue,
            )
        )

    async def remove(self, task_id: int) -> None:
        """
        Удаляет отметку; отсутствие отметки не ошибка
        """
        await self._session.execute(delete(TaskMark).where(TaskMark.task_id == task_id))
