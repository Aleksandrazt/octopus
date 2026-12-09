"""
Выполнение проверок, настроенных оператором Worker
"""

import os
import subprocess
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryFile
from time import monotonic

from .git_cli import GitOperationError
from .process import USE_PROCESS_GROUP, wait_for_process
from .process_env import sanitized_env

CHECK_OUTPUT_TAIL = 2 * 1024


@dataclass(frozen=True)
class CheckResult:
    """
    Код завершения и последние строки настроенной проверки
    """

    exit_code: int
    output: str


def seconds_left(deadline: float) -> int:
    """
    Возвращает время, оставшееся для текущего этапа разработки
    """
    remaining = int(deadline - monotonic())
    if remaining < 1:
        raise GitOperationError("Истекло время этапа разработки")
    return remaining


def run_checks(
    commands: Sequence[tuple[str, ...]], worktree: Path, deadline: float
) -> list[CheckResult]:
    """
    Запускает доверенные команды по порядку и сохраняет диагностику отказов
    """
    env = sanitized_env()
    env["GIT_TERMINAL_PROMPT"] = "0"
    results = []
    for command in commands:
        try:
            with TemporaryFile() as output:
                timeout = seconds_left(deadline)
                with subprocess.Popen(
                    command,
                    cwd=worktree,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=subprocess.STDOUT,
                    start_new_session=USE_PROCESS_GROUP,
                ) as process:
                    code = wait_for_process(process, timeout)
                end = output.seek(0, os.SEEK_END)
                output.seek(max(0, end - CHECK_OUTPUT_TAIL))
                tail = (
                    output.read(CHECK_OUTPUT_TAIL).decode("utf-8", errors="replace") if code else ""
                )
        except subprocess.TimeoutExpired:
            raise GitOperationError(f"Истекло время проверки {len(results) + 1}") from None
        except OSError:
            raise GitOperationError(f"Не удалось запустить проверку {len(results) + 1}") from None
        results.append(CheckResult(code, tail))
    return results
