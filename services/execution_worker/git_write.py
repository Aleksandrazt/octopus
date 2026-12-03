"""
Проверка и выполнение подтверждённых операций записи Git
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

from pydantic import JsonValue

from services.common.schemas.task import Task

from .config import WorkerConfig
from .git_cli import GitOperationError, git_deadline, git_path, read_git, resolve_commit
from .git_input import branch_name, required_text, stash_ref
from .git_read import list_branches, repository_status

logger = logging.getLogger(__name__)
WRITE_LOCK = Lock()
IN_PROGRESS_MARKERS = (
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
)


@dataclass(frozen=True)
class WriteOperation:
    """
    Контекст одной подтверждённой операции
    """

    task: Task
    repository: Path
    config: WorkerConfig
    git_dir: Path
    deadline: float

    @property
    def merge_pending(self) -> bool:
        """
        Проверяет наличие незавершённого слияния
        """
        return (self.git_dir / "MERGE_HEAD").is_file()

    def clean_branch(self, *, allow_detached: bool = False) -> dict[str, JsonValue]:
        """
        Проверяет чистоту рабочего дерева и отсутствие незавершённых операций
        """
        state = repository_status(self.repository, self.deadline)
        if not allow_detached and not state["branch"]:
            raise GitOperationError("Выбери текущую ветку перед операцией")
        if self.merge_pending or any(
            (self.git_dir / marker).exists() for marker in IN_PROGRESS_MARKERS
        ):
            raise GitOperationError("Заверши текущую операцию Git")
        if state["dirty"]:
            raise GitOperationError("Сохрани изменения в рабочем дереве перед операцией")
        return state

    def confirmed_branch(self) -> dict[str, JsonValue]:
        """
        Проверяет, что текущая чистая ветка совпадает с подтверждённой
        """
        state = self.clean_branch()
        if self.task.input.get("expected_branch") != state["branch"]:
            raise GitOperationError("Текущая ветка отличается от подтверждённой")
        return state

    def create_branch(self) -> list[str]:
        """
        Формирует создание локальной ветки от выбранного коммита
        """
        name = branch_name(self.task, "branch")
        start = resolve_commit(
            self.repository, self.task.input.get("start_ref", "HEAD"), self.deadline
        )
        return ["branch", "--", name, start]

    def switch_branch(self) -> list[str]:
        """
        Формирует переключение при чистом рабочем дереве
        """
        self.clean_branch(allow_detached=True)
        return ["switch", "--no-guess", "--", branch_name(self.task, "branch")]

    def delete_branch(self) -> list[str]:
        """
        Повторно проверяет кандидата и хеш перед удалением
        """
        name = branch_name(self.task, "branch")
        base = branch_name(self.task, "base")
        candidates, truncated = list_branches(
            self.repository, self.deadline, base, protected=self.config.protected_branches
        )
        expected = required_text(self.task, "expected_hash")
        if truncated:
            raise GitOperationError("Список кандидатов обрезан, удаление не выполнено")
        if not any(item["name"] == name and item["hash"] == expected for item in candidates):
            raise GitOperationError("Ветка изменилась или не входит в список кандидатов")
        return ["branch", "-d", "--", name]

    def fetch(self) -> list[str]:
        """
        Формирует получение обновлений с настроенного remote
        """
        return ["fetch", "--quiet", "--no-prune", "--no-recurse-submodules"]

    def pull(self) -> list[str]:
        """
        Проверяет upstream и формирует только fast-forward обновление
        """
        if not self.confirmed_branch()["upstream"]:
            raise GitOperationError("Для текущей ветки не настроен upstream")
        return [
            "pull",
            "--quiet",
            "--ff-only",
            "--no-rebase",
            "--no-autostash",
            "--no-recurse-submodules",
        ]

    def merge(self) -> list[str]:
        """
        Формирует слияние без автоматического коммита
        """
        self.confirmed_branch()
        source = branch_name(self.task, "branch")
        return ["merge", "--no-commit", "--no-ff", "--no-autostash", f"refs/heads/{source}"]

    def abort_merge(self) -> list[str]:
        """
        Проверяет наличие слияния перед отменой
        """
        if not self.merge_pending:
            raise GitOperationError("Слияние не запущено")
        return ["merge", "--abort"]

    def create_stash(self) -> list[str]:
        """
        Формирует сохранение отслеживаемых и при необходимости новых файлов
        """
        command = ["stash", "push", "--quiet"]
        if self.task.input.get("include_untracked") is True:
            command.append("--include-untracked")
        if "message" in self.task.input:
            command.extend(["--message", required_text(self.task, "message")])
        return command

    def change_stash(self) -> list[str]:
        """
        Проверяет хеш выбранной записи stash перед изменением
        """
        ref = stash_ref(self.task)
        expected = required_text(self.task, "expected_hash")
        if resolve_commit(self.repository, ref, self.deadline) != expected:
            raise GitOperationError("Запись stash изменилась, обнови список")
        action = required_text(self.task, "action").removeprefix("stash_")
        return ["stash", action, "--quiet", ref]

    def reserve(self) -> None:
        """
        Резервирует UUID в общем каталоге Git перед первым исполнением
        """
        common_dir = git_path(self.repository, "--git-common-dir", self.deadline)
        receipts = common_dir / "conductor-operations"
        try:
            receipts.mkdir(exist_ok=True)
            (receipts / str(self.task.id)).touch(exist_ok=False)
        except FileExistsError as exc:
            raise GitOperationError("Этот UUID уже использован, проверь состояние Git") from exc
        except OSError as exc:
            raise GitOperationError("Репозиторий недоступен для записи") from exc

    def execute(self, action: str, command: list[str]) -> dict[str, JsonValue]:
        """
        Запускает команду и сообщает о конфликте или результате
        """
        try:
            _, truncated = read_git(self.repository, command, self.deadline)
        except GitOperationError as error:
            return self.diagnose(action, error)
        if truncated:
            raise GitOperationError("Вывод Git превысил лимит. Проверь состояние репозитория")
        try:
            state = repository_status(self.repository, self.deadline)
        except GitOperationError as error:
            raise GitOperationError(
                "Git завершил команду, но состояние прочитать не удалось. Проверь репозиторий"
            ) from error
        return {
            "action": action,
            "outcome": "awaiting_manual_commit" if self.merge_pending else "completed",
            "state": state,
        }

    def diagnose(self, action: str, error: GitOperationError) -> dict[str, JsonValue]:
        """
        Дополняет исходную ошибку доступной информацией о состоянии
        """
        try:
            state = repository_status(self.repository, self.deadline)
        except Exception:
            logger.exception("Не удалось прочитать состояние после ошибки Git")
            raise error from None
        files = state["files"]
        if isinstance(files, list) and any(
            isinstance(file, dict) and file["conflict"] for file in files
        ):
            return {"action": action, "outcome": "conflict", "state": state}
        if action == "pull" and state["ahead"] and state["behind"]:
            raise GitOperationError(
                "Локальная и удалённая ветки разошлись, fast-forward невозможен"
            ) from error
        if action in {"fetch", "pull"}:
            raise GitOperationError(
                f"Не удалось выполнить {action}. Проверь доступность remote и права доступа"
            ) from error
        raise error


BUILDERS: dict[str, Callable[[WriteOperation], list[str]]] = {
    "branch_create": WriteOperation.create_branch,
    "switch": WriteOperation.switch_branch,
    "branch_delete": WriteOperation.delete_branch,
    "fetch": WriteOperation.fetch,
    "pull": WriteOperation.pull,
    "merge": WriteOperation.merge,
    "merge_abort": WriteOperation.abort_merge,
    "stash_create": WriteOperation.create_stash,
    "stash_apply": WriteOperation.change_stash,
    "stash_pop": WriteOperation.change_stash,
    "stash_drop": WriteOperation.change_stash,
}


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
        operation = WriteOperation(task, repository, config, git_dir, deadline)
        command = builder(operation)
        operation.reserve()
        return operation.execute(action, command)
    finally:
        WRITE_LOCK.release()
