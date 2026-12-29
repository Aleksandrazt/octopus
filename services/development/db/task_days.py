"""
Раскладка задач по дням в PostgreSQL
"""

from collections.abc import Sequence
from datetime import date

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.development.models.project import TaskDay


class TaskDayRepository:
    """
    Репозиторий раскладки: одна строка на задачу, запись идемпотентна
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Сохранить сессию транзакции
        """
        self._session = session

    async def all(self) -> Sequence[TaskDay]:
        """
        Читает раскладку по номеру задачи
        """
        return (await self._session.scalars(select(TaskDay).order_by(TaskDay.task_id))).all()

    async def put(self, task_id: int, day: date) -> None:
        """
        Ставит задачу на день или переносит её; одновременные запросы не конфликтуют
        """
        statement = insert(TaskDay).values(task_id=task_id, day=day)
        await self._session.execute(
            statement.on_conflict_do_update(
                index_elements=[TaskDay.task_id],
                set_={"day": statement.excluded.day, "updated_at": func.now()},
                # Тот же день не сдвигает время изменения
                where=TaskDay.day != statement.excluded.day,
            )
        )

    async def remove(self, task_id: int) -> None:
        """
        Убирает задачу из раскладки; отсутствие записи не ошибка
        """
        await self._session.execute(delete(TaskDay).where(TaskDay.task_id == task_id))
