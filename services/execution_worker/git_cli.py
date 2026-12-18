"""
Обёртка над Git CLI с ограничением времени и объёма вывода
"""

import os
import subprocess
from pathlib import Path
from time import monotonic
from typing import Final

from pydantic import JsonValue

from services.common.timeouts import git_command_timeout
from services.execution_worker.process import capture_stdout

OUTPUT_LIMIT: Final = 64 * 1024
OUTPUT_LIMIT_LABEL: Final = f"{OUTPUT_LIMIT // 1024} КиБ"
# Настройки поверх конфигурации репозитория: без хуков, fsmonitor, внешних протоколов,
# помощников учётных данных и программ запроса пароля. Локальные пути remote остаются
# доступными (protocol.file не запрещается): ими пользуются bare-репозитории на хосте
HARDENED_CONFIG: Final = (
    "core.fsmonitor=false",
    "core.hooksPath=/dev/null",
    "protocol.ext.allow=never",
    "credential.helper=",
    "core.askPass=",
)
# Окружение Git: без системного gitconfig и без вопросов в терминале
GIT_ENVIRONMENT: Final = {"GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1"}


class GitOperationError(Exception):
    """
    Ожидаемая ошибка операции Git
    """


def git_deadline() -> float:
    """
    Возвращает общий срок выполнения Git-команд одной задачи
    """
    return monotonic() + git_command_timeout()


def output_records(output: bytes, separator: str) -> list[str]:
    """
    Декодирует только полные записи, включая вывод с обрезанным концом
    """
    return output.decode("utf-8", errors="replace").split(separator)[:-1]


def git_path(repository: Path, argument: str, deadline: float) -> Path:
    """
    Определяет каталог Git с учётом связанных рабочих деревьев
    """
    output, _ = read_git(repository, ["rev-parse", "--path-format=absolute", argument], deadline)
    return Path(os.fsdecode(output.rstrip(b"\r\n")))


def merge_head(git_directory: Path) -> Path:
    """
    Возвращает путь маркера незавершённого слияния
    """
    return git_directory / "MERGE_HEAD"


def git_command(repository: Path, args: list[str]) -> list[str]:
    """
    Собирает команду Git с усиленной конфигурацией и доверием только к этому репозиторию
    """
    overrides = (f"safe.directory={repository}", *HARDENED_CONFIG)
    return [
        "git",
        "--no-pager",
        "--no-optional-locks",
        *(part for setting in overrides for part in ("-c", setting)),
        *args,
    ]


def read_git(
    repository: Path,
    args: list[str],
    deadline: float,
    *,
    allowed: tuple[int, ...] = (0,),
    environment: dict[str, str] | None = None,
) -> tuple[bytes, bool]:
    """
    Читает ограниченный объём вывода Git и останавливает команду при превышении лимита
    """
    try:
        output, truncated, status = capture_stdout(
            git_command(repository, args),
            cwd=repository,
            deadline=deadline,
            output_limit=OUTPUT_LIMIT,
            env={**os.environ, **(environment or {}), **GIT_ENVIRONMENT},
        )
        if not truncated and status not in allowed:
            raise GitOperationError("Не удалось прочитать подключённый Git-репозиторий")
        return output, truncated
    except (TimeoutError, subprocess.TimeoutExpired) as exc:
        raise GitOperationError("Истекло время ожидания Git") from exc
    except OSError as exc:
        raise GitOperationError("Не удалось прочитать подключённый Git-репозиторий") from exc


def resolve_commit(repository: Path, reference: JsonValue, deadline: float) -> str:
    """
    Разрешает имя или хеш в полный хеш коммита
    """
    if not isinstance(reference, str) or not reference or "\0" in reference:
        raise GitOperationError("Укажи ссылку на коммит")
    output, _ = read_git(
        repository,
        ["rev-parse", "--verify", "--end-of-options", f"{reference}^{{commit}}"],
        deadline,
    )
    return output.decode("ascii").strip()
