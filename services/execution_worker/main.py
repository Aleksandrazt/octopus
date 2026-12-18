"""
HTTP-интерфейс выполнения фоновых задач
"""

import logging
from typing import Final

from fastapi import Depends, FastAPI
from pydantic import JsonValue

from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.queue_contract import WorkerTask
from services.common.schemas.task import Task, TaskFailure, TaskSuccess
from services.execution_worker.auth import (
    DEFAULT_TOKEN_FILE,
    TOKEN_VARIABLE,
    TokenSource,
    require_token,
)
from services.execution_worker.code_folders import code_folders, repository_info
from services.execution_worker.config import WorkerConfig
from services.execution_worker.env_set_contract import EnvSetStore
from services.execution_worker.env_sets import (
    CredentialsEnvSets,
    project_env_apply,
    project_env_capture,
)
from services.execution_worker.git_cli import GitOperationError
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
from services.execution_worker.lazy_secret import LazySecret
from services.execution_worker.project_env import project_env, project_env_set
from services.execution_worker.projects import DevelopmentProjectResolver, ProjectResolver
from services.execution_worker.task_context import Handler, RepositoryLocks, TaskContext

logger = logging.getLogger(__name__)


def echo(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает исходные аргументы команды
    """
    return ctx.task.input


HANDLERS: Final[dict[WorkerTask, Handler]] = {
    WorkerTask.ECHO: echo,
    WorkerTask.GIT_STATUS: git_status,
    WorkerTask.GIT_DIFF: git_diff,
    WorkerTask.GIT_LOG: git_log,
    WorkerTask.GIT_STASHES: git_stashes,
    WorkerTask.GIT_BRANCHES: git_branches,
    WorkerTask.GIT_MERGE_STATE: git_merge_state,
    WorkerTask.GIT_VERIFY_MERGE: git_verify_merge,
    WorkerTask.GIT_WRITE: git_write,
    WorkerTask.PROJECT_ENV: project_env,
    WorkerTask.PROJECT_ENV_SET: project_env_set,
    WorkerTask.PROJECT_ENV_CAPTURE: project_env_capture,
    WorkerTask.PROJECT_ENV_APPLY: project_env_apply,
    WorkerTask.CODE_FOLDERS: code_folders,
    WorkerTask.REPOSITORY_INFO: repository_info,
}


def create_app(
    config: WorkerConfig,
    resolver: ProjectResolver,
    env_sets: EnvSetStore | None = None,
    *,
    token: TokenSource,
) -> FastAPI:
    """
    Создаёт Worker и внедряет его зависимости

    token — источник токена Task Manager; без токена исполнение задач закрыто.
    """
    app = FastAPI()
    write_locks = RepositoryLocks()

    @app.post("/execute", dependencies=[Depends(require_token(token))])
    def execute(task: Task) -> TaskSuccess | TaskFailure:
        """
        Выполняет задачу и возвращает терминальный исход при ошибке обработчика
        """
        if (handler := HANDLERS.get(task.type)) is None:
            return TaskFailure(error="Неизвестный тип задачи")
        try:
            return TaskSuccess(
                result=handler(TaskContext(task, config, resolver, write_locks, env_sets))
            )
        except GitOperationError as exc:
            return TaskFailure(error=str(exc))
        except Exception:
            logger.exception("Сбой обработчика %s для задачи %s", task.type, task.id)
            return TaskFailure(error=f"Внутренняя ошибка обработчика {task.type}, UUID {task.id}")

    install_monitoring(app, "execution-worker")
    app.include_router(health_router("execution-worker"))
    return app


config = WorkerConfig.from_env()
app = create_app(
    config,
    DevelopmentProjectResolver(config),
    CredentialsEnvSets.from_env(),
    token=LazySecret.from_env(TOKEN_VARIABLE, DEFAULT_TOKEN_FILE),
)
