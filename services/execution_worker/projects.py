"""
Получение пути проекта через Development
"""

import json
import re
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Final, Protocol
from urllib.error import HTTPError
from urllib.request import urlopen
from uuid import UUID

from services.common.timeouts import development_lookup_timeout
from services.execution_worker.config import WorkerConfig
from services.execution_worker.git_cli import GitOperationError

WINDOWS_DRIVE: Final = re.compile(r"^[A-Za-z]:/")
OUTSIDE_ROOT: Final = "Папка проекта находится вне общей папки с кодом"


class ProjectResolver(Protocol):
    """
    Интерфейс получения локального репозитория по UUID проекта
    """

    def resolve(self, project_id: UUID) -> Path:
        """
        Возвращает путь доступного репозитория
        """
        ...


def _host_parts(path: str) -> tuple[bool, list[str]]:
    """
    Делит путь хоста на части с прямыми слэшами и признаком диска Windows
    """
    normalized = path.strip().replace("\\", "/")
    windows = bool(WINDOWS_DRIVE.match(normalized))
    return windows, [part for part in normalized.split("/") if part]


def container_path(local_path: str, host_root: str, mount: Path) -> Path:
    """
    Переводит путь проекта на хосте в путь внутри общей папки, примонтированной в Worker

    Пути Windows сравниваются без учёта регистра, выход за пределы папки отклоняется.
    """
    windows, parts = _host_parts(local_path)
    root_windows, root_parts = _host_parts(host_root)
    if windows != root_windows or not root_parts:
        raise GitOperationError(OUTSIDE_ROOT)
    fold = str.casefold if windows else str
    prefix = [fold(part) for part in parts[: len(root_parts)]]
    if prefix != [fold(part) for part in root_parts]:
        raise GitOperationError(OUTSIDE_ROOT)
    relative = parts[len(root_parts) :]
    if not relative or any(part in {".", ".."} for part in relative):
        raise GitOperationError(OUTSIDE_ROOT)
    target = mount.joinpath(*relative)
    resolved_mount = mount.resolve()
    if not target.resolve().is_relative_to(resolved_mount):
        raise GitOperationError(OUTSIDE_ROOT)
    return target


@dataclass(frozen=True, slots=True)
class DevelopmentProjectResolver:
    """
    Находит репозиторий проекта из Development в общей папке с кодом или в одиночном подключении
    """

    config: WorkerConfig
    open_url: Callable[..., AbstractContextManager[IO[bytes]]] = urlopen

    def resolve(self, project_id: UUID) -> Path:
        """
        Проверяет регистрацию проекта и возвращает путь в Worker
        """
        if not self.config.code_root_host and not self.config.project_path:
            raise GitOperationError("Git-репозиторий не подключён к Worker")
        local_path = self._local_path(project_id)
        if self.config.code_root_host:
            return container_path(local_path, self.config.code_root_host, self.config.code_root)
        if local_path != self.config.project_path:
            raise GitOperationError("Путь проекта не соответствует подключённому репозиторию")
        return self.config.mount

    def _local_path(self, project_id: UUID) -> str:
        """
        Читает путь проекта на хосте из Development
        """
        development_url = self.config.development_url.rstrip("/")
        try:
            with self.open_url(
                f"{development_url}/projects/{project_id}", timeout=development_lookup_timeout()
            ) as response:
                project = json.load(response)
        except HTTPError as exc:
            message = "Проект не найден" if exc.code == 404 else "Development недоступен"
            raise GitOperationError(message) from exc
        except (OSError, ValueError) as exc:
            raise GitOperationError("Не удалось получить проект из Development") from exc
        local_path = project.get("local_path") if isinstance(project, dict) else None
        if not isinstance(local_path, str) or not local_path:
            raise GitOperationError("Development вернул проект без пути")
        return local_path
