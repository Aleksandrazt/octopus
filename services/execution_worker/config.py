"""
Настройки Worker, загружаемые один раз при создании приложения
"""

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

DEFAULT_DEVELOPMENT_URL: Final = "http://development:8000"
DEFAULT_CODE_ROOT: Final = Path("/code")
PROTECTED_BRANCHES: Final = frozenset({"main", "master"})
CODE_ROOTS_SEPARATOR: Final = ";"


@dataclass(frozen=True, slots=True)
class CodeRoot:
    """
    Папка с кодом: путь на хосте и точка монтирования в Worker
    """

    host: str
    mount: Path


@dataclass(frozen=True, slots=True)
class WorkerConfig:
    """
    Сопоставление пути проекта и доступ к Git
    """

    project_path: str | None = None
    development_url: str = DEFAULT_DEVELOPMENT_URL
    allow_write: bool = False
    protected_branches: frozenset[str] = PROTECTED_BRANCHES
    mount: Path = Path("/git-project")
    # Одна общая папка с кодом: путь на хосте и точка монтирования в Worker
    code_root_host: str | None = None
    code_root: Path = DEFAULT_CODE_ROOT
    # Несколько папок с кодом по слотам: N-я папка смонтирована в code_root/N.
    # Пустой слот сохраняет нумерацию остальных
    code_roots_host: tuple[str, ...] = ()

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
        return cls(
            project_path=os.getenv("GIT_PROJECT_PATH") or None,
            code_root_host=os.getenv("GIT_CODE_ROOT_HOST") or None,
            code_root=Path(os.getenv("GIT_CODE_ROOT") or DEFAULT_CODE_ROOT),
            code_roots_host=tuple(
                part.strip() for part in os.getenv("GIT_CODE_ROOTS", "").split(CODE_ROOTS_SEPARATOR)
            ),
            development_url=os.getenv("DEVELOPMENT_URL", DEFAULT_DEVELOPMENT_URL),
            allow_write=os.getenv("GIT_ALLOW_WRITE") == "1",
            protected_branches=PROTECTED_BRANCHES | names,
        )

    @property
    def code_roots(self) -> tuple[CodeRoot, ...]:
        """
        Папки с кодом, доступные Worker: слоты GIT_CODE_ROOTS или одна GIT_CODE_ROOT_HOST
        """
        slots = tuple(
            CodeRoot(host.rstrip("/\\"), self.code_root / str(index))
            for index, host in enumerate(self.code_roots_host, start=1)
            if host
        )
        if slots:
            return slots
        if self.code_root_host:
            return (CodeRoot(self.code_root_host.rstrip("/\\"), self.code_root),)
        return ()
