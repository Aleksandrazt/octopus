"""
HTTP-интерфейс выполнения фоновых задач
"""

import logging

from fastapi import FastAPI
from pydantic import JsonValue

from services.common.health import health_router
from services.common.queue_contract import ClaudeTask, WorkerTask
from services.common.schemas.task import Task, TaskFailure, TaskSuccess
from services.execution_worker.claude import Claude, ClaudeClient, ClaudeError
from services.execution_worker.config import WorkerConfig
from services.execution_worker.development_tasks import drafts, implement, review_and_check
from services.execution_worker.development_worktree import cleanup_worktree
from services.execution_worker.env_sets import project_env_apply, project_env_capture
from services.execution_worker.git_cli import GitOperationError
from services.execution_worker.git_diagnostics import apply_conflict, diagnose, propose_conflict
from services.execution_worker.git_drafts import commit_message, pull_request_description
from services.execution_worker.git_read import (
    git_branches,
    git_diff,
    git_log,
    git_merge_state,
    git_stashes,
    git_status,
    git_verify_merge,
)
from services.execution_worker.git_write import git_write
from services.execution_worker.project_env import project_env, project_env_set
from services.execution_worker.projects import DevelopmentProjectResolver, ProjectResolver
from services.execution_worker.task_context import Handler, RepositoryLocks, TaskContext

logger = logging.getLogger(__name__)


def echo(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает исходные аргументы команды
    """
    return ctx.task.input


HANDLERS: dict[WorkerTask | ClaudeTask, Handler] = {
    WorkerTask.ECHO: echo,
    WorkerTask.GIT_STATUS: git_status,
    WorkerTask.GIT_DIFF: git_diff,
    WorkerTask.GIT_LOG: git_log,
    WorkerTask.GIT_STASHES: git_stashes,
    WorkerTask.GIT_BRANCHES: git_branches,
    WorkerTask.GIT_MERGE_STATE: git_merge_state,
    WorkerTask.GIT_VERIFY_MERGE: git_verify_merge,
    WorkerTask.GIT_WRITE: git_write,
    WorkerTask.GIT_APPLY_CONFLICT: apply_conflict,
    WorkerTask.GIT_CLEANUP_WORKTREE: cleanup_worktree,
    WorkerTask.PROJECT_ENV: project_env,
    WorkerTask.PROJECT_ENV_SET: project_env_set,
    WorkerTask.PROJECT_ENV_CAPTURE: project_env_capture,
    WorkerTask.PROJECT_ENV_APPLY: project_env_apply,
    ClaudeTask.DEVELOP: implement,
    ClaudeTask.REVIEW: review_and_check,
    ClaudeTask.DEVELOPMENT_DRAFTS: drafts,
    ClaudeTask.DIAGNOSE: diagnose,
    ClaudeTask.CONFLICT_PROPOSAL: propose_conflict,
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
    write_locks = RepositoryLocks()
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
                result=handler(TaskContext(task, config, resolver, write_locks, claude))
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
