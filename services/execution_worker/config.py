"""
Настройки Worker, загружаемые один раз при создании приложения
"""

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Self

DEFAULT_DEVELOPMENT_URL = "http://development:8000"
DEFAULT_CODE_ROOT = Path("/code")
PROTECTED_BRANCHES = frozenset({"main", "master"})


@dataclass(frozen=True, slots=True)
class WorkerConfig:
    """
    Сопоставление пути проекта, доступ к Git и запуск Claude Code
    """

    project_path: str | None = None
    development_url: str = DEFAULT_DEVELOPMENT_URL
    allow_write: bool = False
    protected_branches: frozenset[str] = PROTECTED_BRANCHES
    mount: Path = Path("/git-project")
    # Общая папка с кодом: путь на хосте и точка монтирования в Worker
    code_root_host: str | None = None
    code_root: Path = DEFAULT_CODE_ROOT
    claude_timeout: int = 0
    development_checks: tuple[tuple[str, ...], ...] = ()

    @classmethod
    def from_env(cls) -> Self:
        """
        Загружает параметры процесса и добавляет защищённые ветки
        """
        names = {
            name
            for raw in os.getenv("GIT_PROTECTED_BRANCHES", "").split(",")
            if (name := raw.strip())
        }
        claude_timeout = int(os.getenv("CLAUDE_CODE_TIMEOUT_SECONDS") or "0")
        if claude_timeout < 0:
            raise ValueError("CLAUDE_CODE_TIMEOUT_SECONDS должен быть неотрицательным")
        checks = json.loads(os.getenv("DEVELOPMENT_CHECK_COMMANDS") or "[]")
        if not isinstance(checks, list) or any(
            not isinstance(command, list)
            or not command
            or any(not isinstance(arg, str) or "\0" in arg for arg in command)
            or not command[0]
            for command in checks
        ):
            raise ValueError("DEVELOPMENT_CHECK_COMMANDS должен содержать списки аргументов команд")
        return cls(
            project_path=os.getenv("GIT_PROJECT_PATH") or None,
            code_root_host=os.getenv("GIT_CODE_ROOT_HOST") or None,
            code_root=Path(os.getenv("GIT_CODE_ROOT") or DEFAULT_CODE_ROOT),
            development_url=os.getenv("DEVELOPMENT_URL", DEFAULT_DEVELOPMENT_URL),
            allow_write=os.getenv("GIT_ALLOW_WRITE") == "1",
            protected_branches=PROTECTED_BRANCHES | names,
            claude_timeout=claude_timeout,
            development_checks=tuple(tuple(command) for command in checks),
        )
