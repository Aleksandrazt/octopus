"""
Обзор папок с кодом и сведения о репозитории для формы проекта
"""

from pathlib import Path
from typing import Final
from urllib.parse import urlsplit, urlunsplit

from pydantic import JsonValue

from services.execution_worker.config import CodeRoot
from services.execution_worker.git_cli import GitOperationError, git_deadline, read_git
from services.execution_worker.projects import (
    WINDOWS_DRIVE,
    container_path,
    is_root_path,
    root_of,
)
from services.execution_worker.task_context import TaskContext

FOLDER_LIMIT: Final = 500
DEFAULT_REMOTE: Final = "origin"
DEFAULT_BRANCHES: Final = ("main", "master")
FOLDER_NOT_FOUND: Final = "Папка не найдена на компьютере"
CODE_ROOTS_MISSING: Final = (
    "Папки с кодом не подключены к Worker: перечисли их в CODE_ROOT_1, CODE_ROOT_2… "
    "в корневом .env и перезапусти Worker"
)


def _roots(ctx: TaskContext) -> tuple[CodeRoot, ...]:
    """
    Возвращает подключённые папки с кодом или объясняет, как их подключить
    """
    if not (roots := ctx.config.code_roots):
        raise GitOperationError(CODE_ROOTS_MISSING)
    return roots


def _separator(host_root: str) -> str:
    """
    Разделитель путей хоста: обратный слэш у дисков Windows, иначе прямой
    """
    return "\\" if WINDOWS_DRIVE.match(host_root.replace("\\", "/") + "/") else "/"


def _requested(ctx: TaskContext) -> str | None:
    """
    Читает запрошенный путь хоста; пусто — верхний уровень со списком папок с кодом
    """
    requested = ctx.task.input.get("path")
    if requested is None or requested == "":
        return None
    if not isinstance(requested, str):
        raise GitOperationError("Путь папки должен быть строкой")
    return requested.rstrip("/\\")


def _in_worker(path: str, root: CodeRoot) -> Path:
    """
    Путь Worker для папки хоста внутри папки с кодом, включая саму папку
    """
    return root.mount if is_root_path(path, root) else container_path(path, root.host, root.mount)


def _top_level(roots: tuple[CodeRoot, ...]) -> dict[str, JsonValue]:
    """
    Верхний уровень обзора: сами подключённые папки с кодом
    """
    folders: list[JsonValue] = [
        {"name": root.host, "path": root.host, "repository": (root.mount / ".git").exists()}
        for root in roots
    ]
    return {"root": "", "path": "", "parent": None, "folders": folders, "truncated": False}


def code_folders(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Перечисляет вложенные папки внутри папок с кодом и отмечает Git-репозитории

    Без пути возвращает сами папки с кодом. Скрытые папки и ссылки наружу не показываются.
    """
    roots = _roots(ctx)
    host_path = _requested(ctx)
    if host_path is None:
        return _top_level(roots)
    root = root_of(host_path, roots)
    directory = _in_worker(host_path, root)
    if not directory.is_dir():
        raise GitOperationError(FOLDER_NOT_FOUND)
    mount = root.mount.resolve()
    separator = _separator(root.host)
    folders: list[JsonValue] = []
    for entry in sorted(directory.iterdir(), key=lambda entry: entry.name.casefold()):
        if entry.name.startswith(".") or not entry.is_dir():
            continue
        if not entry.resolve().is_relative_to(mount):
            continue
        folders.append(
            {
                "name": entry.name,
                "path": f"{host_path}{separator}{entry.name}",
                "repository": (entry / ".git").exists(),
            }
        )
    # Выше папки с кодом — список всех подключённых папок
    parent = "" if is_root_path(host_path, root) else host_path.rsplit(separator, 1)[0]
    return {
        "root": root.host,
        "path": host_path,
        "parent": parent,
        "folders": folders[:FOLDER_LIMIT],
        "truncated": len(folders) > FOLDER_LIMIT,
    }


def _git_text(repository: Path, args: list[str], deadline: float) -> str | None:
    """
    Возвращает вывод команды Git или None, если она завершилась ошибкой
    """
    try:
        output, _ = read_git(repository, args, deadline)
    except GitOperationError:
        return None
    return output.decode("utf-8", errors="replace").strip() or None


def _without_credentials(url: str) -> str:
    """
    Убирает логин и токен из HTTPS-адреса remote, чтобы не показывать их в интерфейсе
    """
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or "@" not in parts.netloc:
        return url
    return urlunsplit(parts._replace(netloc=parts.netloc.rsplit("@", 1)[1]))


def _default_branch(repository: Path, remote: str | None, deadline: float) -> str | None:
    """
    Определяет основную ветку: HEAD удалённого репозитория, затем main или master
    """
    if remote:
        head = _git_text(
            repository, ["symbolic-ref", "--short", f"refs/remotes/{remote}/HEAD"], deadline
        )
        if head and head.startswith(f"{remote}/"):
            return head.removeprefix(f"{remote}/")
    for branch in DEFAULT_BRANCHES:
        if _git_text(repository, ["rev-parse", "--verify", f"refs/heads/{branch}"], deadline):
            return branch
    return _git_text(repository, ["branch", "--show-current"], deadline)


def repository_info(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Читает адрес remote и основную ветку репозитория в папке, ещё не сохранённой в проекте

    Заодно проверяет папку перед сохранением проекта: она должна существовать внутри
    подключённых папок с кодом.
    """
    host_path = _requested(ctx)
    if host_path is None:
        raise GitOperationError("Укажи папку в path")
    directory = _in_worker(host_path, root_of(host_path, _roots(ctx)))
    if not directory.is_dir():
        raise GitOperationError(FOLDER_NOT_FOUND)
    if not (directory / ".git").exists():
        return {"repository": False, "remote": None, "default_branch": None}
    deadline = git_deadline()
    remotes = (_git_text(directory, ["remote"], deadline) or "").split()
    remote = DEFAULT_REMOTE if DEFAULT_REMOTE in remotes else next(iter(remotes), None)
    url = _git_text(directory, ["remote", "get-url", remote], deadline) if remote else None
    return {
        "repository": True,
        "remote": _without_credentials(url) if url else None,
        "default_branch": _default_branch(directory, remote, deadline),
    }
