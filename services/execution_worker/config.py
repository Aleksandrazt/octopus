"""
Настройки Worker, загружаемые один раз при создании приложения
"""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class WorkerConfig:
    """
    Сопоставление пути проекта и настройки доступа к Git
    """

    project_path: str | None = None
    development_url: str = "http://development:8000"
    allow_write: bool = False
    protected_branches: frozenset[str] = frozenset({"main", "master"})
    mount: Path = Path("/git-project")

    @classmethod
    def from_env(cls) -> "WorkerConfig":
        """
        Загружает параметры процесса и добавляет защищённые ветки
        """
        names = os.getenv("GIT_PROTECTED_BRANCHES", "").split(",")
        return cls(
            project_path=os.getenv("GIT_PROJECT_PATH"),
            development_url=os.getenv("DEVELOPMENT_URL", "http://development:8000"),
            allow_write=os.getenv("GIT_ALLOW_WRITE") == "1",
            protected_branches=frozenset({"main", "master", *(name.strip() for name in names)}),
        )
