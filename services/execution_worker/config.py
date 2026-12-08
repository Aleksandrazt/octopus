"""
Настройки Worker, загружаемые один раз при создании приложения
"""

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_DEVELOPMENT_URL = "http://development:8000"
PROTECTED_BRANCHES = frozenset({"main", "master"})


@dataclass(frozen=True)
class WorkerConfig:
    """
    Сопоставление пути проекта и настройки доступа к Git
    """

    project_path: str | None = None
    development_url: str = DEFAULT_DEVELOPMENT_URL
    allow_write: bool = False
    protected_branches: frozenset[str] = PROTECTED_BRANCHES
    mount: Path = Path("/git-project")

    @classmethod
    def from_env(cls) -> "WorkerConfig":
        """
        Загружает параметры процесса и добавляет защищённые ветки
        """
        names = {
            name
            for raw in os.getenv("GIT_PROTECTED_BRANCHES", "").split(",")
            if (name := raw.strip())
        }
        return cls(
            project_path=os.getenv("GIT_PROJECT_PATH"),
            development_url=os.getenv("DEVELOPMENT_URL", DEFAULT_DEVELOPMENT_URL),
            allow_write=os.getenv("GIT_ALLOW_WRITE") == "1",
            protected_branches=PROTECTED_BRANCHES | names,
        )
