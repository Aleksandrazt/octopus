"""
Управление рабочим деревом отдельного запуска разработки
"""

from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

from pydantic import JsonValue

from services.execution_worker.git_cli import (
    GitOperationError,
    git_deadline,
    git_path,
    read_git,
    resolve_commit,
)
from services.execution_worker.git_drafts import complete_diff
from services.execution_worker.git_input import required_uuid
from services.execution_worker.git_read import repository_status
from services.execution_worker.task_context import TaskContext, requires_confirmed_write

RUNS_DIRECTORY = "conductor-runs"


def run_branch(run_id: UUID) -> str:
    """
    Возвращает имя собственной ветки запуска разработки
    """
    return f"conductor/run-{run_id}"


def worktree_label(run_id: UUID) -> str:
    """
    Возвращает путь worktree запуска относительно корня репозитория для ответа задачи
    """
    return f".git/{RUNS_DIRECTORY}/{run_id}"


def worktree_path(repository: Path, run_id: UUID) -> Path:
    """
    Возвращает путь запуска внутри общего каталога Git
    """
    common = git_path(repository, "--git-common-dir", git_deadline())
    if common != (repository / ".git").resolve():
        raise GitOperationError("Для разработки подключи основной Git-репозиторий")
    directory = common / RUNS_DIRECTORY
    path = directory / str(run_id)
    if directory.resolve() != directory or path.resolve() != path:
        raise GitOperationError("Путь worktree содержит перенаправление")
    return path


def create_worktree(repository: Path, run_id: UUID, base_ref: str) -> tuple[Path, str]:
    """
    Создаёт отдельную рабочую ветку от указанного коммита
    """
    path = worktree_path(repository, run_id)
    if path.exists():
        raise GitOperationError("Worktree запуска уже существует. Проверь результат вручную")
    deadline = git_deadline()
    base = resolve_commit(repository, base_ref, deadline)
    branch = run_branch(run_id)
    read_git(repository, ["worktree", "add", "-b", branch, str(path), base], deadline)
    return path, base


def read_worktree(repository: Path, run_id: UUID, base: str) -> Path:
    """
    Проверяет идентичность worktree и сохранённого исходного коммита
    """
    path = verify_worktree(repository, run_id)
    deadline = git_deadline()
    if resolve_commit(path, "HEAD", deadline) != base:
        raise GitOperationError("Базовый коммит worktree изменился во время запуска")
    return path


def verify_worktree(repository: Path, run_id: UUID) -> Path:
    """
    Проверяет принадлежность worktree репозиторию запуска
    """
    path = worktree_path(repository, run_id)
    deadline = git_deadline()
    if not (path / ".git").is_file() or (path / ".git").is_symlink():
        raise GitOperationError("Worktree запуска недоступен")
    if git_path(path, "--git-common-dir", deadline) != git_path(
        repository, "--git-common-dir", deadline
    ):
        raise GitOperationError("Worktree не относится к репозиторию запуска")
    return path


@requires_confirmed_write("Для уборки worktree нужны разрешение записи и подтверждение")
def cleanup_worktree(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Удаляет чистый worktree и ветку запуска, уже слитую в текущую ветку проекта
    """
    run_id = required_uuid(ctx.task, "run_id", "Ожидается UUID запуска в run_id")
    repository = ctx.repository()
    branch = run_branch(run_id)
    if branch in ctx.config.protected_branches:
        raise GitOperationError("Ветка запуска защищена от удаления")
    with ctx.writing():
        deadline = git_deadline()
        path = worktree_path(repository, run_id)
        existing, _ = read_git(repository, ["branch", "--list", branch], deadline)
        if not existing and not path.exists():
            return {"branch": branch, "removed": True}
        branch_head = resolve_commit(repository, f"refs/heads/{branch}", deadline)
        base = resolve_commit(repository, "HEAD", deadline)
        merged, truncated = read_git(
            repository, ["merge-base", "--all", branch_head, base], deadline
        )
        if truncated or merged.decode("ascii").splitlines() != [branch_head]:
            raise GitOperationError("Ветка запуска ещё не слита в текущую ветку проекта")
        if path.exists():
            worktree = verify_worktree(repository, run_id)
            status = repository_status(worktree, deadline)
            if status.dirty or status.branch != branch:
                raise GitOperationError("В worktree есть изменения или выбрана другая ветка")
            read_git(repository, ["worktree", "remove", str(worktree)], deadline)
        read_git(repository, ["branch", "-d", "--", branch], deadline)
        return {"branch": branch, "removed": True}


def worktree_diff(worktree: Path, base: str) -> bytes:
    """
    Снимает diff с новыми файлами через временный индекс
    """
    with TemporaryDirectory(prefix="conductor-index-") as directory:
        environment = {"GIT_INDEX_FILE": str(Path(directory) / "index")}
        deadline = git_deadline()
        read_git(worktree, ["read-tree", base], deadline, environment=environment)
        read_git(worktree, ["add", "-A", "--", "."], deadline, environment=environment)
        diff, truncated = read_git(
            worktree,
            ["diff", "--cached", "--no-color", "--no-textconv", "--no-ext-diff", base, "--"],
            deadline,
            environment=environment,
        )
    return complete_diff(diff.decode("utf-8", errors="replace"), truncated)
