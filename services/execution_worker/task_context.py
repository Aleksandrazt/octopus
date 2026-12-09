"""
Зависимости обработчиков фоновых задач
"""

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from threading import Lock
from typing import Protocol
from uuid import UUID

from pydantic import JsonValue

from services.common.schemas.task import Task

from .claude import Claude
from .config import WorkerConfig
from .git_cli import GitOperationError
from .projects import ProjectResolver


@dataclass(frozen=True)
class TaskContext:
    """
    Предоставляет обработчику команду, настройки и доступ к репозиторию по запросу
    """

    task: Task
    config: WorkerConfig
    resolver: ProjectResolver
    write_lock: Lock
    claude: Claude

    def repository(self) -> Path:
        """
        Проверяет UUID проекта и находит подключённый репозиторий
        """
        raw_id = self.task.input.get("project_id")
        try:
            if not isinstance(raw_id, str):
                raise ValueError
            project_id = UUID(raw_id)
        except ValueError:
            raise GitOperationError("Ожидается UUID проекта в project_id") from None
        repository = self.resolver.resolve(project_id)
        if not (repository / ".git").exists():
            raise GitOperationError("Не удалось прочитать подключённый Git-репозиторий")
        return repository

    @contextmanager
    def writing(self) -> Iterator[None]:
        """
        Резервирует право записи на время операции без ожидания
        """
        if not self.write_lock.acquire(blocking=False):
            raise GitOperationError("В репозитории уже выполняется операция записи")
        try:
            yield
        finally:
            self.write_lock.release()


class Handler(Protocol):
    """
    Исполняет фоновую команду Worker
    """

    def __call__(self, ctx: TaskContext) -> dict[str, JsonValue]:
        """
        Возвращает JSON-результат команды
        """
        ...
