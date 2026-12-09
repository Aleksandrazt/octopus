"""
Проверка и выполнение подтверждённых операций записи Git
"""

import logging
from collections.abc import Callable
from enum import StrEnum
from pathlib import Path
from uuid import UUID

from pydantic import JsonValue

from services.common.schemas.task import Task
from services.execution_worker.git_actions import GitAction
from services.execution_worker.git_cli import (
    GitOperationError,
    git_deadline,
    git_path,
    read_git,
    resolve_commit,
)
from services.execution_worker.git_input import required_text
from services.execution_worker.git_read import RepositoryState, repository_status
from services.execution_worker.git_write_commands import BUILDERS, WriteCommand
from services.execution_worker.task_context import TaskContext, requires_confirmed_write

logger = logging.getLogger(__name__)


class WriteOutcome(StrEnum):
    """
    Исход операции записи, который получает Workflow
    """

    COMPLETED = "completed"
    CONFLICT = "conflict"
    AWAITING_MANUAL_COMMIT = "awaiting_manual_commit"


type ConflictDetails = Callable[[WriteCommand, RepositoryState], dict[str, JsonValue]]
type FailureExplanation = Callable[[GitAction, RepositoryState], str]


def reserve_task(git_directory: Path, task_id: UUID) -> None:
    """
    Резервирует UUID в общем каталоге Git перед первым исполнением
    """
    receipts = git_directory / "conductor-operations"
    try:
        receipts.mkdir(exist_ok=True)
        (receipts / str(task_id)).touch(exist_ok=False)
    except FileExistsError as exc:
        raise GitOperationError("Этот UUID уже использован, проверь состояние Git") from exc
    except OSError as exc:
        raise GitOperationError("Репозиторий недоступен для записи") from exc


def _execute(
    operation: WriteCommand, action: GitAction, command: list[str]
) -> dict[str, JsonValue]:
    """
    Запускает команду и сообщает о конфликте или результате
    """
    try:
        _, truncated = read_git(operation.repository, command, operation.deadline)
    except GitOperationError as error:
        return diagnose(operation, action, error)
    if truncated:
        raise GitOperationError("Вывод Git превысил лимит. Проверь состояние репозитория")
    try:
        state = repository_status(operation.repository, operation.deadline)
    except GitOperationError as error:
        raise GitOperationError(
            "Git завершил команду, но состояние прочитать не удалось. Проверь репозиторий"
        ) from error
    outcome = (
        WriteOutcome.AWAITING_MANUAL_COMMIT if operation.merge_pending else WriteOutcome.COMPLETED
    )
    return {"action": action, "outcome": outcome, "state": state.payload()}


def _merge_details(operation: WriteCommand, state: RepositoryState) -> dict[str, JsonValue]:
    """
    Добавляет к конфликту слияния ветки и коммиты для последующей проверки
    """
    try:
        source = resolve_commit(operation.repository, "MERGE_HEAD", operation.deadline)
    except GitOperationError:
        logger.warning("Не удалось зафиксировать исходный коммит слияния")
        return {}
    return {
        "merge": {
            "project_id": operation.task.input["project_id"],
            "source_branch": operation.task.input["branch"],
            "target_branch": state.branch,
            "source_commit": source,
            "target_commit": state.head,
        }
    }


def _explain_remote_failure(action: GitAction, state: RepositoryState) -> str:
    """
    Объясняет сбой обмена с remote
    """
    return f"Не удалось выполнить {action}. Проверь доступность remote и права доступа"


def _explain_pull_failure(action: GitAction, state: RepositoryState) -> str:
    """
    Отличает расхождение веток от недоступности remote
    """
    if state.ahead and state.behind:
        return "Локальная и удалённая ветки разошлись, fast-forward невозможен"
    return _explain_remote_failure(action, state)


CONFLICT_DETAILS: dict[GitAction, ConflictDetails] = {
    GitAction.MERGE: _merge_details,
}
FAILURE_EXPLANATIONS: dict[GitAction, FailureExplanation] = {
    GitAction.FETCH: _explain_remote_failure,
    GitAction.PULL: _explain_pull_failure,
}


def diagnose(
    operation: WriteCommand, action: GitAction, error: GitOperationError
) -> dict[str, JsonValue]:
    """
    Дополняет исходную ошибку доступной информацией о состоянии
    """
    try:
        state = repository_status(operation.repository, operation.deadline)
    except (GitOperationError, OSError, ValueError):
        logger.exception("Не удалось прочитать состояние после ошибки Git")
        # Сбой дополнительного чтения уже записан в журнал, пользователю важна первичная ошибка
        raise error from None
    if state.has_conflicts:
        details = CONFLICT_DETAILS.get(action)
        return {
            "action": action,
            "outcome": WriteOutcome.CONFLICT,
            "state": state.payload(),
            **(details(operation, state) if details else {}),
        }
    if (explain := FAILURE_EXPLANATIONS.get(action)) is None:
        raise error
    raise GitOperationError(explain(action, state)) from error


def _write_action(task: Task) -> GitAction:
    """
    Читает операцию записи, для которой зарегистрирована сборка команды
    """
    action = required_text(task, "action")
    if action not in BUILDERS:
        raise GitOperationError("Неизвестная операция Git")
    return GitAction(action)


@requires_confirmed_write("Для операции нужны разрешение записи и подтверждение")
def git_write(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Выполняет подтверждённое действие через зарегистрированный обработчик
    """
    task, repository, config = ctx.task, ctx.repository(), ctx.config
    action = _write_action(task)
    with ctx.writing():
        deadline = git_deadline()
        git_dir = git_path(repository, "--git-dir", deadline)
        operation = WriteCommand(task, repository, config, git_dir, deadline)
        command = BUILDERS[action](operation)
        common_dir = git_path(operation.repository, "--git-common-dir", operation.deadline)
        reserve_task(common_dir, task.id)
        return _execute(operation, action, command)
