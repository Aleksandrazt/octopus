"""
Проверка и выполнение подтверждённых операций записи Git
"""

import logging
from pathlib import Path
from threading import Lock

from pydantic import JsonValue

from services.common.schemas.task import Task

from .config import WorkerConfig
from .git_cli import GitOperationError, git_deadline, git_path, read_git, resolve_commit
from .git_input import required_text
from .git_read import repository_status
from .git_write_commands import BUILDERS, WriteCommand

logger = logging.getLogger(__name__)
WRITE_LOCK = Lock()


def reserve(operation: WriteCommand) -> None:
    """
    Резервирует UUID в общем каталоге Git перед первым исполнением
    """
    common_dir = git_path(operation.repository, "--git-common-dir", operation.deadline)
    receipts = common_dir / "conductor-operations"
    try:
        receipts.mkdir(exist_ok=True)
        (receipts / str(operation.task.id)).touch(exist_ok=False)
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
        "state": state,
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
    files = state["files"]
    if isinstance(files, list) and any(
        isinstance(file, dict) and file["conflict"] for file in files
    ):
        result: dict[str, JsonValue] = {"action": action, "outcome": "conflict", "state": state}
        if action == "merge":
            try:
                source = resolve_commit(operation.repository, "MERGE_HEAD", operation.deadline)
            except GitOperationError:
                logger.warning("Не удалось зафиксировать исходный коммит слияния")
            else:
                result["merge"] = {
                    "project_id": operation.task.input["project_id"],
                    "source_branch": operation.task.input["branch"],
                    "target_branch": state["branch"],
                    "source_commit": source,
                    "target_commit": state["head"],
                }
        return result
    if action == "pull" and state["ahead"] and state["behind"]:
        raise GitOperationError(
            "Локальная и удалённая ветки разошлись, fast-forward невозможен"
        ) from error
    if action in {"fetch", "pull"}:
        raise GitOperationError(
            f"Не удалось выполнить {action}. Проверь доступность remote и права доступа"
        ) from error
    raise error


def git_write(task: Task, repository: Path, config: WorkerConfig) -> dict[str, JsonValue]:
    """
    Выполняет подтверждённое действие через зарегистрированный обработчик
    """
    if not config.allow_write or task.input.get("confirmed") is not True:
        raise GitOperationError("Для операции нужны разрешение записи и подтверждение")
    action = required_text(task, "action")
    if (builder := BUILDERS.get(action)) is None:
        raise GitOperationError("Неизвестная операция Git")
    if not WRITE_LOCK.acquire(blocking=False):
        raise GitOperationError("В репозитории уже выполняется операция записи")
    try:
        deadline = git_deadline()
        git_dir = git_path(repository, "--git-dir", deadline)
        operation = WriteCommand(task, repository, config, git_dir, deadline)
        command = builder(operation)
        reserve(operation)
        return execute(operation, action, command)
    finally:
        WRITE_LOCK.release()
