"""
Сценарии своих отметок очерёдности задач Битрикс24
"""

from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager

from services.common.db.transactions import Transactions
from services.development.contracts import TaskMarkData, TaskMarks
from services.development.enums import TaskQueue


class TaskMarkService[Session]:
    """
    Отметки «сейчас», «дальше» и «на паузе» живут только в Conductor и в Битрикс24 не уходят
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], TaskMarks],
    ) -> None:
        """
        Сохранить движок для открытия транзакций
        """
        self._engine = engine
        self._repository_factory = repository_factory

    @asynccontextmanager
    async def _repository(self) -> AsyncIterator[TaskMarks]:
        """
        Открывает репозиторий в границах транзакции
        """
        async with self._engine.transaction() as session:
            yield self._repository_factory(session)

    async def marks(self) -> Sequence[TaskMarkData]:
        """
        Вернуть все отметки
        """
        async with self._repository() as repository:
            return await repository.all()

    async def mark(self, task_id: int, queue: TaskQueue) -> None:
        """
        Поставить задаче отметку вместо прежней
        """
        async with self._repository() as repository:
            await repository.put(task_id, queue)

    async def unmark(self, task_id: int) -> None:
        """
        Снять отметку задачи
        """
        async with self._repository() as repository:
            await repository.remove(task_id)
