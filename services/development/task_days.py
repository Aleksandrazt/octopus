"""
Сценарии своей раскладки задач Битрикс24 по дням
"""

from collections.abc import Callable, Sequence
from datetime import date

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.development.contracts import TaskDayData, TaskDays


class TaskDayService[Session]:
    """
    Дни работы над задачами живут только в Octopus: срок и колонка в Битрикс24 не меняются
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], TaskDays],
    ) -> None:
        """
        Сохранить движок и фабрику репозиториев для открытия транзакций
        """
        self._days = UnitOfWork(engine, repository_factory)

    async def days(self) -> Sequence[TaskDayData]:
        """
        Вернуть всю раскладку
        """
        async with self._days() as days:
            return await days.all()

    async def place(self, task_id: int, day: date) -> None:
        """
        Поставить задачу на день вместо прежнего
        """
        async with self._days() as days:
            await days.put(task_id, day)

    async def release(self, task_id: int) -> None:
        """
        Убрать задачу из раскладки
        """
        async with self._days() as days:
            await days.remove(task_id)
