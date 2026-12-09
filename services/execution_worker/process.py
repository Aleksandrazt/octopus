"""
Остановка дочерних процессов и ожидание результата
"""

import os
import signal
import subprocess
import sys
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext, suppress
from pathlib import Path
from tempfile import TemporaryFile
from time import monotonic
from typing import IO, Any

USE_PROCESS_GROUP = sys.platform != "win32"

type ProcessStream = int | IO[Any] | None


def start_process(
    command: Sequence[str],
    *,
    cwd: Path,
    env: dict[str, str],
    stdin: ProcessStream,
    stdout: ProcessStream,
    stderr: ProcessStream,
) -> subprocess.Popen[bytes]:
    """
    Запускает процесс в отдельной группе там, где её можно остановить целиком
    """
    return subprocess.Popen(
        command,
        cwd=cwd,
        env=env,
        stdin=stdin,
        stdout=stdout,
        stderr=stderr,
        start_new_session=USE_PROCESS_GROUP,
    )


def stop_process(process: subprocess.Popen[bytes]) -> None:
    """
    Завершает процесс и его группу там, где доступны группы процессов
    """
    if not USE_PROCESS_GROUP:
        process.kill()
        return
    with suppress(ProcessLookupError):
        os.killpg(process.pid, signal.SIGKILL)


def wait_for_process(process: subprocess.Popen[bytes], timeout: float) -> int:
    """
    Останавливает процесс при истечении времени и возвращает код завершения
    """
    try:
        return process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        stop_process(process)
        raise


def capture_stdout(
    command: list[str],
    *,
    cwd: Path,
    env: dict[str, str],
    deadline: float,
    output_limit: int,
    input_data: bytes | None = None,
) -> tuple[bytes, bool, int | None]:
    """
    Читает ограниченный вывод и завершает группу при превышении лимита или таймауте
    """
    with (
        TemporaryFile() if input_data is not None else nullcontext() as request,
        ThreadPoolExecutor(max_workers=1) as reader,
    ):
        if request is not None and input_data is not None:
            request.write(input_data)
            request.seek(0)
        with start_process(
            command,
            cwd=cwd,
            env=env,
            stdin=request if request is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        ) as process:
            if process.stdout is None:
                raise OSError("Не удалось открыть поток вывода процесса")
            pending = reader.submit(process.stdout.read, output_limit + 1)
            try:
                output = pending.result(timeout=max(0, deadline - monotonic()))
                if len(output) > output_limit:
                    return output[:output_limit], True, None
                return output, False, process.wait(timeout=max(0, deadline - monotonic()))
            finally:
                if process.poll() is None or not pending.done():
                    stop_process(process)
