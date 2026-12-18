"""
Обработчики чтения состояния, веток, истории и stash
"""

from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Final

from pydantic import JsonValue

from services.execution_worker.git_cli import (
    GitOperationError,
    git_deadline,
    git_path,
    merge_head,
    output_records,
    read_git,
    resolve_commit,
)
from services.execution_worker.git_input import branch_name, stash_ref
from services.execution_worker.task_context import TaskContext

STATUS_PATH_FIELD: Final = {"1": 8, "u": 10, "?": 1}


@dataclass(frozen=True, slots=True)
class RepositoryFile:
    """
    Состояние одного файла в рабочем дереве Git
    """

    status: str
    path: str
    conflict: bool


@dataclass(frozen=True, slots=True)
class RepositoryState:
    """
    Снимок ветки, рабочего дерева и состояния синхронизации
    """

    branch: str | None
    head: str | None
    upstream: str | None
    ahead: int
    behind: int
    dirty: bool
    files: list[RepositoryFile]
    truncated: bool

    @property
    def has_conflicts(self) -> bool:
        """
        Сообщает о наличии конфликтующих файлов
        """
        return any(file.conflict for file in self.files)

    def payload(self) -> dict[str, JsonValue]:
        """
        Формирует совместимый ответ API
        """
        return asdict(self)


def git_status(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает текущую ветку и наличие изменений в подключённом репозитории
    """
    repository = ctx.repository()
    return repository_status(repository, git_deadline()).payload()


def repository_status(repository: Path, deadline: float) -> RepositoryState:
    """
    Читает состояние ветки, сведения об upstream и статусы файлов
    """
    output, truncated = read_git(
        repository,
        [
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--no-renames",
            "--untracked-files=normal",
            "--ignore-submodules=dirty",
        ],
        deadline,
    )
    headers = {}
    files: list[RepositoryFile] = []
    for line in output_records(output, "\0"):
        kind = line[:1]
        if line.startswith("# "):
            _, name, value = line.split(" ", 2)
            headers[name] = value
        elif (path_field := STATUS_PATH_FIELD.get(kind)) is not None:
            fields = line.split(" ", path_field)
            files.append(
                RepositoryFile("??" if kind == "?" else fields[1], fields[path_field], kind == "u")
            )
    branch = headers.get("branch.head")
    ahead, behind = headers.get("branch.ab", "+0 -0").split()
    return RepositoryState(
        branch=None if branch == "(detached)" else branch,
        head=headers.get("branch.oid"),
        upstream=headers.get("branch.upstream"),
        ahead=int(ahead[1:]),
        behind=int(behind[1:]),
        dirty=truncated or bool(files),
        files=files,
        truncated=truncated,
    )


def git_diff(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает изменения в индексе и рабочем дереве и список неотслеживаемых файлов
    """
    task, repository = ctx.task, ctx.repository()
    deadline = git_deadline()
    diff = [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--ignore-submodules=dirty",
        "--submodule=short",
    ]
    if "from_ref" in task.input or "to_ref" in task.input:
        source = resolve_commit(repository, task.input.get("from_ref"), deadline)
        target = resolve_commit(repository, task.input.get("to_ref"), deadline)
        output, truncated = read_git(repository, [*diff, source, target, "--"], deadline)
        return {"diff": output.decode("utf-8", errors="replace"), "truncated": truncated}
    staged, staged_truncated = read_git(repository, [*diff, "--cached", "--"], deadline)
    unstaged, unstaged_truncated = read_git(repository, [*diff, "--"], deadline)
    untracked, untracked_truncated = read_git(
        repository, ["ls-files", "--others", "--exclude-standard", "-z"], deadline
    )
    return {
        "staged": staged.decode("utf-8", errors="replace"),
        "unstaged": unstaged.decode("utf-8", errors="replace"),
        "untracked": list(output_records(untracked, "\0")),
        "truncated": {
            "staged": staged_truncated,
            "unstaged": unstaged_truncated,
            "untracked": untracked_truncated,
        },
    }


def git_log(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает историю текущей ветки с ограничением числа коммитов
    """
    task, repository = ctx.task, ctx.repository()
    limit = task.input.get("limit", 20)
    if type(limit) is not int or not 1 <= limit <= 100:
        raise GitOperationError("limit должен быть целым числом от 1 до 100")
    output, truncated = read_git(
        repository,
        [
            "log",
            "-z",
            "--no-show-signature",
            "--no-decorate",
            "--no-patch",
            "--format=%H%x00%aI%x00%an%x00%s",
            f"--max-count={limit + 1}",
            "--ignore-missing",
            "HEAD",
            "--",
        ],
        git_deadline(),
    )
    fields = output_records(output, "\0")
    commits: list[JsonValue] = [
        {"hash": sha, "authored_at": authored_at, "author": author, "subject": subject}
        for sha, authored_at, author, subject in zip(
            fields[0::4], fields[1::4], fields[2::4], fields[3::4], strict=False
        )
    ]
    return {"commits": commits[:limit], "truncated": truncated or len(commits) > limit}


def list_branches(
    repository: Path,
    deadline: float,
    base: str | None = None,
    *,
    protected: frozenset[str] = frozenset(),
) -> tuple[list[dict[str, JsonValue]], bool]:
    """
    Читает ветки или локальные ветки, слитые в выбранную базу
    """
    args = ["for-each-ref", "--format=%(HEAD)%00%(refname)%00%(objectname)%00%(worktreepath)"]
    if base is not None:
        args.extend([f"--merged=refs/heads/{base}", "refs/heads"])
    else:
        args.extend(["refs/heads", "refs/remotes"])
    output, truncated = read_git(repository, args, deadline)
    branches = []
    for line in output_records(output, "\n"):
        current, ref, sha, worktree = line.split("\0", 3)
        is_remote = ref.startswith("refs/remotes/")
        name = ref.removeprefix("refs/remotes/" if is_remote else "refs/heads/")
        if is_remote and name.endswith("/HEAD"):
            continue
        if base is not None:
            occupied = bool(worktree) or current == "*"
            if occupied or name in protected or name == base:
                continue
        branches.append({"name": name, "hash": sha, "current": current == "*", "remote": is_remote})
    return branches, truncated


def git_branches(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает локальные и удалённые ветки или кандидатов на удаление
    """
    task, repository, config = ctx.task, ctx.repository(), ctx.config
    base = branch_name(task, "base") if "base" in task.input else None
    branches, truncated = list_branches(
        repository, git_deadline(), base, protected=config.protected_branches
    )
    return {"branches": list(branches), "truncated": truncated}


def git_stashes(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Возвращает список stash или изменения выбранной записи
    """
    task, repository = ctx.task, ctx.repository()
    deadline = git_deadline()
    if "index" in task.input:
        output, truncated = read_git(
            repository,
            [
                "stash",
                "show",
                "-p",
                "--include-untracked",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                stash_ref(task),
            ],
            deadline,
        )
        return {"diff": output.decode("utf-8", errors="replace"), "truncated": truncated}
    output, truncated = read_git(
        repository, ["stash", "list", "--format=%gd%x00%H%x00%gs"], deadline
    )
    entries: list[JsonValue] = []
    for line in output_records(output, "\n"):
        selector, sha, subject = line.split("\0", 2)
        entries.append({"index": int(selector[7:-1]), "hash": sha, "subject": subject})
    return {"entries": entries, "truncated": truncated}


def git_merge_state(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Проверяет, можно ли завершить начатое слияние ручным коммитом
    """
    repository = ctx.repository()
    deadline = git_deadline()
    if not merge_head(git_path(repository, "--git-dir", deadline)).is_file():
        raise GitOperationError("Слияние не запущено")
    conflicts, truncated = read_git(
        repository, ["diff", "--no-ext-diff", "--name-only", "--diff-filter=U", "-z"], deadline
    )
    return {
        "ready_for_commit": not conflicts and not truncated,
        "conflicts": list(output_records(conflicts, "\0")),
        "truncated": truncated,
    }


def git_verify_merge(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Проверяет, что целевая ветка содержит оба коммита исходного слияния
    """
    task, repository = ctx.task, ctx.repository()
    deadline = git_deadline()
    state = repository_status(repository, deadline)
    if (
        state.branch != task.input.get("target_branch")
        or state.truncated
        or state.has_conflicts
        or merge_head(git_path(repository, "--git-dir", deadline)).exists()
    ):
        return {"verified": False}
    head = resolve_commit(repository, state.head, deadline)
    for key in ("source_commit", "target_commit"):
        commit = resolve_commit(repository, task.input.get(key), deadline)
        bases, truncated = read_git(
            repository, ["merge-base", "--all", commit, head], deadline, allowed=(0, 1)
        )
        if truncated or bases.decode("ascii").splitlines() != [commit]:
            return {"verified": False}
    return {"verified": True}
