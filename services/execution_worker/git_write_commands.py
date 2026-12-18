"""
Подготовка команд Git и проверка их предусловий
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from services.common.schemas.task import Task
from services.execution_worker.config import WorkerConfig
from services.execution_worker.git_actions import GitAction
from services.execution_worker.git_cli import (
    GitOperationError,
    merge_head,
    read_git,
    resolve_commit,
)
from services.execution_worker.git_input import branch_name, required_text, stash_ref
from services.execution_worker.git_read import RepositoryState, list_branches, repository_status

DEFAULT_REMOTE: Final = "origin"
REMOTE_NAME: Final = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
FORCE_KEYS: Final = frozenset({"force", "force_with_lease", "force_if_includes"})

IN_PROGRESS_MARKERS: Final = (
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
)


@dataclass(frozen=True, slots=True)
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

    @property
    def operation_pending(self) -> bool:
        """
        Проверяет наличие незавершённого слияния, rebase, cherry-pick или revert
        """
        return self.merge_pending or any(
            (self.git_dir / marker).exists() for marker in IN_PROGRESS_MARKERS
        )

    def clean_branch(self, *, allow_detached: bool = False) -> RepositoryState:
        """
        Проверяет чистоту рабочего дерева и отсутствие незавершённых операций
        """
        state = repository_status(self.repository, self.deadline)
        if not allow_detached and not state.branch:
            raise GitOperationError("Выбери текущую ветку перед операцией")
        if self.operation_pending:
            raise GitOperationError("Заверши текущую операцию Git")
        if state.dirty:
            raise GitOperationError("Сохрани изменения в рабочем дереве перед операцией")
        return state

    def confirmed_branch(self) -> RepositoryState:
        """
        Проверяет, что текущая чистая ветка совпадает с подтверждённой
        """
        state = self.clean_branch()
        if self.task.input.get("expected_branch") != state.branch:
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
        if not self.confirmed_branch().upstream:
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

    def push(self) -> list[str]:
        """
        Формирует отправку текущей ветки без принудительной перезаписи

        Ветка должна совпадать с подтверждённой и не входить в защищённые.
        """
        if FORCE_KEYS & self.task.input.keys():
            raise GitOperationError("Принудительная отправка не поддерживается")
        name = branch_name(self.task, "branch")
        state = repository_status(self.repository, self.deadline)
        if not state.branch:
            raise GitOperationError("Выбери текущую ветку перед отправкой")
        if state.branch != name:
            raise GitOperationError("Текущая ветка отличается от подтверждённой")
        if name in self.config.protected_branches:
            raise GitOperationError("Защищённую ветку отправляет только пользователь вручную")
        if self.operation_pending:
            raise GitOperationError("Заверши текущую операцию Git")
        remote = self._remote()
        set_upstream = self.task.input.get("set_upstream", state.upstream is None)
        if not isinstance(set_upstream, bool):
            raise GitOperationError("set_upstream должен быть логическим значением")
        command = ["push", "--porcelain", "--no-verify"]
        if set_upstream:
            command.append("--set-upstream")
        return [*command, "--", remote, f"refs/heads/{name}:refs/heads/{name}"]

    def _remote(self) -> str:
        """
        Проверяет имя remote и его наличие в репозитории
        """
        remote = self.task.input.get("remote", DEFAULT_REMOTE)
        if not isinstance(remote, str) or not REMOTE_NAME.match(remote):
            raise GitOperationError("Недопустимое имя remote")
        output, _ = read_git(self.repository, ["remote"], self.deadline)
        if remote not in output.decode("utf-8", errors="replace").split():
            raise GitOperationError(f"Remote {remote} не настроен в репозитории")
        return remote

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


BUILDERS: Final[dict[GitAction, Callable[[WriteCommand], list[str]]]] = {
    GitAction.BRANCH_CREATE: WriteCommand.create_branch,
    GitAction.SWITCH: WriteCommand.switch_branch,
    GitAction.BRANCH_DELETE: WriteCommand.delete_branch,
    GitAction.FETCH: WriteCommand.fetch,
    GitAction.PULL: WriteCommand.pull,
    GitAction.MERGE: WriteCommand.merge,
    GitAction.MERGE_ABORT: WriteCommand.abort_merge,
    GitAction.STASH_CREATE: WriteCommand.create_stash,
    GitAction.STASH_APPLY: WriteCommand.change_stash,
    GitAction.STASH_POP: WriteCommand.change_stash,
    GitAction.STASH_DROP: WriteCommand.change_stash,
    GitAction.PUSH: WriteCommand.push,
}
