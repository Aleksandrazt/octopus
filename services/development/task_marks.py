"""
Сценарии своих отметок очерёдности задач Битрикс24
"""

from collections.abc import Callable, Sequence

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.development.contracts import TaskMarkData, TaskMarks
from services.development.enums import TaskQueue


class TaskMarkService[Session]:
    """
    Отметки «сейчас», «дальше» и «на паузе» живут только в Octopus и в Битрикс24 не уходят
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], TaskMarks],
    ) -> None:
        """
        Сохранить движок и фабрику репозиториев для открытия транзакций
        """
        self._marks = UnitOfWork(engine, repository_factory)

    async def marks(self) -> Sequence[TaskMarkData]:
        """
        Вернуть все отметки
        """
        async with self._marks() as marks:
            return await marks.all()

    async def mark(self, task_id: int, queue: TaskQueue) -> None:
        """
        Поставить задаче отметку вместо прежней
        """
        async with self._marks() as marks:
            await marks.put(task_id, queue)

    async def unmark(self, task_id: int) -> None:
        """
        Снять отметку задачи
        """
        async with self._marks() as marks:
            await marks.remove(task_id)
