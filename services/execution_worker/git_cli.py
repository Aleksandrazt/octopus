"""
Обёртка над Git CLI с ограничением времени и объёма вывода
"""

import os
import signal
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from pathlib import Path
from time import monotonic

from pydantic import JsonValue

from services.common.timeouts import git_command_timeout

OUTPUT_LIMIT = 64 * 1024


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


def stop_git(process: subprocess.Popen[bytes]) -> None:
    """
    Останавливает Git и на Linux и macOS завершает его группу процессов
    """
    if sys.platform == "win32":
        process.kill()
        return
    with suppress(ProcessLookupError):
        os.killpg(process.pid, signal.SIGKILL)


def read_git(
    repository: Path, args: list[str], deadline: float, *, allowed: tuple[int, ...] = (0,)
) -> tuple[bytes, bool]:
    """
    Читает ограниченный объём вывода Git и останавливает команду при превышении лимита
    """
    command = [
        "git",
        "--no-pager",
        "--no-optional-locks",
        "-c",
        f"safe.directory={repository}",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "protocol.ext.allow=never",
        *args,
    ]
    try:
        with (
            ThreadPoolExecutor(max_workers=1) as reader,
            subprocess.Popen(
                command,
                cwd=repository,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
                start_new_session=sys.platform != "win32",
            ) as process,
        ):
            assert process.stdout is not None
            pending = reader.submit(process.stdout.read, OUTPUT_LIMIT + 1)
            try:
                output = pending.result(timeout=max(0, deadline - monotonic()))
                if len(output) > OUTPUT_LIMIT:
                    return output[:OUTPUT_LIMIT], True
                if process.wait(timeout=max(0, deadline - monotonic())) not in allowed:
                    raise GitOperationError("Не удалось прочитать подключённый Git-репозиторий")
                return output, False
            finally:
                if process.poll() is None or not pending.done():
                    stop_git(process)
                pending.result()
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
