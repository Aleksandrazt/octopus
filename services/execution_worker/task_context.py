"""
Зависимости обработчиков фоновых задач
"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from functools import wraps
from pathlib import Path
from threading import Lock
from typing import Final, Protocol

from pydantic import JsonValue

from services.common.schemas.task import Task
from services.execution_worker.config import WorkerConfig
from services.execution_worker.env_set_contract import EnvSetStore
from services.execution_worker.git_cli import GitOperationError
from services.execution_worker.git_input import required_uuid
from services.execution_worker.projects import ProjectResolver

CONFIRMED_KEY: Final = "confirmed"
REPOSITORY_KEY: Final = "repository"


class RepositoryLocks:
    """
    Блокировки записи по репозиториям: разные репозитории пишутся параллельно
    """

    def __init__(self) -> None:
        """
        Создаёт пустой реестр блокировок
        """
        self._guard = Lock()
        self._locks: dict[Path, Lock] = {}

    def for_repository(self, repository: Path) -> Lock:
        """
        Возвращает блокировку репозитория, создавая её при первом обращении
        """
        key = repository.resolve()
        with self._guard:
            return self._locks.setdefault(key, Lock())


@dataclass(frozen=True, slots=True)
class TaskContext:
    """
    Предоставляет обработчику команду, настройки и доступ к репозиторию по запросу

    env_sets — хранилище наборов env; без него задачи наборов отвечают, что Worker не
    подключён к Credentials.
    """

    task: Task
    config: WorkerConfig
    resolver: ProjectResolver
    write_locks: RepositoryLocks
    env_sets: EnvSetStore | None = None
    # Репозиторий ищется через Development один раз за задачу
    _resolved: dict[str, Path] = field(default_factory=dict, repr=False)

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
        if (cached := self._resolved.get(REPOSITORY_KEY)) is not None:
            return cached
        project_id = required_uuid(self.task, "project_id", "Ожидается UUID проекта в project_id")
        repository = self.resolver.resolve(project_id)
        if not (repository / ".git").exists():
            raise GitOperationError("Не удалось прочитать подключённый Git-репозиторий")
        self._resolved[REPOSITORY_KEY] = repository
        return repository

    @contextmanager
    def writing(self) -> Iterator[None]:
        """
        Резервирует право записи в репозиторий задачи на время операции без ожидания
        """
        lock = self.write_locks.for_repository(self.repository())
        if not lock.acquire(blocking=False):
            raise GitOperationError("В репозитории уже выполняется операция записи")
        try:
            yield
        finally:
            lock.release()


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


WRITE_DISABLED: Final = (
    "Запись в репозитории выключена в Worker: задай GIT_ALLOW_WRITE=1 в корневом .env "
    "и перезапусти Worker"
)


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
            Проверяет условие до обращения к репозиторию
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


def requires_confirmed_write(error: str) -> HandlerDecorator:
    """
    Требует разрешения записи в Worker и подтверждения пользователя

    Каждое невыполненное условие объясняется своим сообщением, начиная с настроек Worker.
    """

    def decorate(handler: Handler) -> Handler:
        """
        Оборачивает обработчик проверками от настроек Worker к подтверждению пользователя
        """
        guarded = _requires(lambda ctx: ctx.confirmed, error)(handler)
        return _requires(lambda ctx: ctx.config.allow_write, WRITE_DISABLED)(guarded)

    return decorate
