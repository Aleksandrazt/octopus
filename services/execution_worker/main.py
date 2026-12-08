"""
HTTP-интерфейс выполнения фоновых задач
"""

import logging
from functools import partial
from uuid import UUID

from fastapi import FastAPI

from services.common.health import health_router
from services.common.schemas.task import Task, TaskFailure, TaskSuccess

from .config import WorkerConfig
from .git_cli import GitOperationError
from .git_read import (
    git_branches,
    git_diff,
    git_log,
    git_merge_state,
    git_stashes,
    git_status,
    git_verify_merge,
)
from .git_write import git_write
from .projects import DevelopmentProjectResolver, ProjectResolver

logger = logging.getLogger(__name__)
READ_HANDLERS = {
    "git_status": git_status,
    "git_diff": git_diff,
    "git_log": git_log,
    "git_stashes": git_stashes,
    "git_merge_state": git_merge_state,
    "git_verify_merge": git_verify_merge,
}


def project_id(task: Task) -> UUID:
    """
    Разбирает входной UUID проекта
    """
    raw_id = task.input.get("project_id")
    if isinstance(raw_id, str):
        try:
            return UUID(raw_id)
        except ValueError as exc:
            raise GitOperationError("Ожидается UUID проекта в project_id") from exc
    raise GitOperationError("Ожидается UUID проекта в project_id")


def create_app(config: WorkerConfig, resolver: ProjectResolver) -> FastAPI:
    """
    Создаёт Worker с внедряемым источником путей проектов
    """
    app = FastAPI()
    handlers = {
        **READ_HANDLERS,
        "git_branches": partial(git_branches, config=config),
        "git_write": partial(git_write, config=config),
    }

    @app.post("/execute")
    def execute(task: Task) -> TaskSuccess | TaskFailure:
        """
        Выполняет задачу и возвращает терминальный исход при ошибке обработчика
        """
        if task.type == "echo":
            return TaskSuccess(result=task.input)
        if (handler := handlers.get(task.type)) is None:
            return TaskFailure(error="Неизвестный тип задачи")
        try:
            repository = resolver.resolve(project_id(task))
            if not (repository / ".git").exists():
                raise GitOperationError("Не удалось прочитать подключённый Git-репозиторий")
            return TaskSuccess(result=handler(task, repository))
        except GitOperationError as exc:
            return TaskFailure(error=str(exc))
        except Exception:
            logger.exception("Сбой обработчика %s для задачи %s", task.type, task.id)
            return TaskFailure(error=f"Внутренняя ошибка обработчика {task.type}, UUID {task.id}")

    app.include_router(health_router("execution-worker"))
    return app


config = WorkerConfig.from_env()
app = create_app(config, DevelopmentProjectResolver(config))
