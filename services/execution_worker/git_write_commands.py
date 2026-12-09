"""
Подготовка команд Git и проверка их предусловий
"""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from pydantic import JsonValue

from services.common.schemas.task import Task

from .config import WorkerConfig
from .git_cli import GitOperationError, merge_head, resolve_commit
from .git_input import branch_name, required_text, stash_ref
from .git_read import list_branches, repository_status

IN_PROGRESS_MARKERS = (
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
)


@dataclass(frozen=True)
class WriteCommand:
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
        return merge_head(self.git_dir).is_file()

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


BUILDERS: dict[str, Callable[[WriteCommand], list[str]]] = {
    "branch_create": WriteCommand.create_branch,
    "switch": WriteCommand.switch_branch,
    "branch_delete": WriteCommand.delete_branch,
    "fetch": WriteCommand.fetch,
    "pull": WriteCommand.pull,
    "merge": WriteCommand.merge,
    "merge_abort": WriteCommand.abort_merge,
    "stash_create": WriteCommand.create_stash,
    "stash_apply": WriteCommand.change_stash,
    "stash_pop": WriteCommand.change_stash,
    "stash_drop": WriteCommand.change_stash,
}
