"""
Получение пути проекта через Development
"""

import json
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Protocol
from urllib.error import HTTPError
from urllib.request import urlopen
from uuid import UUID

from services.common.timeouts import development_lookup_timeout
from services.execution_worker.config import WorkerConfig
from services.execution_worker.git_cli import GitOperationError


class ProjectResolver(Protocol):
    """
    Интерфейс получения локального репозитория по UUID проекта
    """

    def resolve(self, project_id: UUID) -> Path:
        """
        Возвращает путь доступного репозитория
        """
        ...


@dataclass(frozen=True, slots=True)
class DevelopmentProjectResolver:
    """
    Сверяет актуальный путь из Development с настройкой подключения
    """

    config: WorkerConfig
    open_url: Callable[..., AbstractContextManager[IO[bytes]]] = urlopen

    def resolve(self, project_id: UUID) -> Path:
        """
        Проверяет регистрацию проекта и возвращает путь в Worker
        """
        if not self.config.project_path:
            raise GitOperationError("Git-репозиторий не подключён к Worker")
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

        if not isinstance(project, dict) or project.get("local_path") != self.config.project_path:
            raise GitOperationError("Путь проекта не соответствует подключённому репозиторию")
        return self.config.mount
