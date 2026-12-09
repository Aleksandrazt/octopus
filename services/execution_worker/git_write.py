"""
Проверка и выполнение подтверждённых операций записи Git
"""

import logging
from pathlib import Path
from uuid import UUID

from pydantic import JsonValue

from .git_cli import GitOperationError, git_deadline, git_path, read_git, resolve_commit
from .git_input import required_text
from .git_read import repository_status
from .git_write_commands import BUILDERS, WriteCommand
from .task_context import TaskContext

logger = logging.getLogger(__name__)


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


def execute(operation: WriteCommand, action: str, command: list[str]) -> dict[str, JsonValue]:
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
    return {
        "action": action,
        "outcome": "awaiting_manual_commit" if operation.merge_pending else "completed",
        "state": state.payload(),
    }


def diagnose(
    operation: WriteCommand, action: str, error: GitOperationError
) -> dict[str, JsonValue]:
    """
    Дополняет исходную ошибку доступной информацией о состоянии
    """
    try:
        state = repository_status(operation.repository, operation.deadline)
    except Exception:
        logger.exception("Не удалось прочитать состояние после ошибки Git")
        raise error from None
    if state.has_conflicts:
        result: dict[str, JsonValue] = {
            "action": action,
            "outcome": "conflict",
            "state": state.payload(),
        }
        if action == "merge":
            try:
                source = resolve_commit(operation.repository, "MERGE_HEAD", operation.deadline)
            except GitOperationError:
                logger.warning("Не удалось зафиксировать исходный коммит слияния")
            else:
                result["merge"] = {
                    "project_id": operation.task.input["project_id"],
                    "source_branch": operation.task.input["branch"],
                    "target_branch": state.branch,
                    "source_commit": source,
                    "target_commit": state.head,
                }
        return result
    if action == "pull" and state.ahead and state.behind:
        raise GitOperationError(
            "Локальная и удалённая ветки разошлись, fast-forward невозможен"
        ) from error
    if action in {"fetch", "pull"}:
        raise GitOperationError(
            f"Не удалось выполнить {action}. Проверь доступность remote и права доступа"
        ) from error
    raise error


def git_write(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Выполняет подтверждённое действие через зарегистрированный обработчик
    """
    task, repository, config = ctx.task, ctx.repository(), ctx.config
    if not config.allow_write or task.input.get("confirmed") is not True:
        raise GitOperationError("Для операции нужны разрешение записи и подтверждение")
    action = required_text(task, "action")
    if (builder := BUILDERS.get(action)) is None:
        raise GitOperationError("Неизвестная операция Git")
    with ctx.writing():
        deadline = git_deadline()
        git_dir = git_path(repository, "--git-dir", deadline)
        operation = WriteCommand(task, repository, config, git_dir, deadline)
        command = builder(operation)
        common_dir = git_path(operation.repository, "--git-common-dir", operation.deadline)
        reserve_task(common_dir, task.id)
        return execute(operation, action, command)
