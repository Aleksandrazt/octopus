"""
HTTP-интерфейс выполнения фоновых задач
"""

import logging
from threading import Lock

from fastapi import FastAPI
from pydantic import JsonValue

from services.common.health import health_router
from services.common.queue_contract import ClaudeTask
from services.common.schemas.task import Task, TaskFailure, TaskSuccess

from .claude import Claude, ClaudeClient, ClaudeError
from .config import WorkerConfig
from .development_tasks import drafts, implement, review_and_check
from .development_worktree import cleanup_worktree
from .git_cli import GitOperationError
from .git_diagnostics import apply_conflict, diagnose, propose_conflict
from .git_drafts import commit_message, pull_request_description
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
from .task_context import Handler, TaskContext

logger = logging.getLogger(__name__)


def echo(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает исходные аргументы команды
    """
    return ctx.task.input


HANDLERS: dict[str, Handler] = {
    "git_status": git_status,
    "git_diff": git_diff,
    "git_log": git_log,
    "git_stashes": git_stashes,
    "git_merge_state": git_merge_state,
    "git_verify_merge": git_verify_merge,
    "echo": echo,
    "git_branches": git_branches,
    "git_write": git_write,
    ClaudeTask.DEVELOP: implement,
    ClaudeTask.REVIEW: review_and_check,
    ClaudeTask.DEVELOPMENT_DRAFTS: drafts,
    ClaudeTask.DIAGNOSE: diagnose,
    ClaudeTask.CONFLICT_PROPOSAL: propose_conflict,
    "git_apply_conflict": apply_conflict,
    "git_cleanup_worktree": cleanup_worktree,
    ClaudeTask.COMMIT_MESSAGE: commit_message,
    ClaudeTask.PR_DESCRIPTION: pull_request_description,
}


def create_app(
    config: WorkerConfig, resolver: ProjectResolver, *, claude: Claude | None = None
) -> FastAPI:
    """
    Создаёт Worker и внедряет его зависимости
    """
    app = FastAPI()
    write_lock = Lock()
    claude = claude or ClaudeClient()

    @app.post("/execute")
    def execute(task: Task) -> TaskSuccess | TaskFailure:
        """
        Выполняет задачу и возвращает терминальный исход при ошибке обработчика
        """
        if (handler := HANDLERS.get(task.type)) is None:
            return TaskFailure(error="Неизвестный тип задачи")
        try:
            return TaskSuccess(
                result=handler(TaskContext(task, config, resolver, write_lock, claude))
            )
        except (GitOperationError, ClaudeError) as exc:
            return TaskFailure(error=str(exc))
        except Exception:
            logger.exception("Сбой обработчика %s для задачи %s", task.type, task.id)
            return TaskFailure(error=f"Внутренняя ошибка обработчика {task.type}, UUID {task.id}")

    app.include_router(health_router("execution-worker"))
    return app


config = WorkerConfig.from_env()
app = create_app(config, DevelopmentProjectResolver(config))
