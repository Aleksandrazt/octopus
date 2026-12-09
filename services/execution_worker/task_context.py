"""
Зависимости обработчиков фоновых задач
"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from functools import wraps
from pathlib import Path
from threading import Lock
from typing import Protocol

from pydantic import JsonValue

from services.common.schemas.task import Task
from services.execution_worker.claude import Claude
from services.execution_worker.config import WorkerConfig
from services.execution_worker.git_cli import GitOperationError
from services.execution_worker.git_input import required_uuid
from services.execution_worker.projects import ProjectResolver

CONFIRMED_KEY = "confirmed"


@dataclass(frozen=True, slots=True)
class TaskContext:
    """
    Предоставляет обработчику команду, настройки и доступ к репозиторию по запросу
    """

    task: Task
    config: WorkerConfig
    resolver: ProjectResolver
    write_lock: Lock
    claude: Claude

    @property
    def confirmed(self) -> bool:
        """
        Сообщает, подтвердил ли пользователь операцию в аргументах задачи
        """
        return self.task.input.get(CONFIRMED_KEY) is True

    @property
    def write_confirmed(self) -> bool:
        """
        Сообщает, разрешена ли запись в Worker и подтверждена ли операция
        """
        return self.config.allow_write and self.confirmed

    def repository(self) -> Path:
        """
        Проверяет UUID проекта и находит подключённый репозиторий
        """
        project_id = required_uuid(self.task, "project_id", "Ожидается UUID проекта в project_id")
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


type HandlerDecorator = Callable[[Handler], Handler]
type ContextCheck = Callable[[TaskContext], bool]


def _requires(check: ContextCheck, error: str) -> HandlerDecorator:
    """
    Запускает обработчик только при выполненном условии, иначе сообщает ошибку
    """

    def decorate(handler: Handler) -> Handler:
        """
        Оборачивает обработчик проверкой условия
        """

        @wraps(handler)
        def guarded(ctx: TaskContext) -> dict[str, JsonValue]:
            """
            Проверяет условие до обращения к репозиторию и Claude Code
            """
            if not check(ctx):
                raise GitOperationError(error)
            return handler(ctx)

        return guarded

    return decorate


def requires_confirmation(error: str) -> HandlerDecorator:
    """
    Требует подтверждения пользователя в аргументе confirmed
    """
    return _requires(lambda ctx: ctx.confirmed, error)


def requires_confirmed_write(error: str, *, claude: bool = False) -> HandlerDecorator:
    """
    Требует разрешения записи в Worker, подтверждения и при необходимости Claude Code
    """
    return _requires(
        lambda ctx: ctx.write_confirmed and (not claude or bool(ctx.config.claude_timeout)),
        error,
    )
