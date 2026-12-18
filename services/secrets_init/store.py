"""
Каталог файлов секретов в томе Compose
"""

import os
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Final

from services.common.backup_format.volumes import FILES_OWNER
from services.secrets_init.specs import (
    CREDENTIALS_CONSUMERS,
    SERVICE_TOKENS_FILE,
    SecretSpec,
    consumer_token_file,
)

# Файлы читают сервисы под разными пользователями, в том числе PostgreSQL
FILE_MODE: Final = 0o644


class Outcome(StrEnum):
    """
    Что secrets-init сделал с файлом секрета
    """

    GENERATED = "generated"
    SEEDED = "seeded"
    KEPT = "kept"


@dataclass(frozen=True, slots=True)
class SecretStore:
    """
    Создаёт недостающие файлы секретов и никогда не перезаписывает существующие
    """

    directory: Path

    def ensure(self, spec: SecretSpec, env: Mapping[str, str]) -> Outcome:
        """
        Создать файл секрета из переменной окружения или нового случайного значения
        """
        path = self.directory / spec.file
        if path.exists():
            return Outcome.KEPT
        seed = env.get(spec.seed_variable, "").strip()
        self._write(path, seed or spec.generate())
        return Outcome.SEEDED if seed else Outcome.GENERATED

    def write_service_tokens(self) -> None:
        """
        Собрать SERVICE_TOKENS для Credentials из токенов сервисов-потребителей
        """
        pairs = (
            f"{service}:{self.read(consumer_token_file(service))}"
            for service in CREDENTIALS_CONSUMERS
        )
        self._write(self.directory / SERVICE_TOKENS_FILE, ",".join(pairs))

    def copy_to(self, target: Path, files: Iterable[str]) -> None:
        """
        Положить копии файлов в каталог сервиса; лишние секреты оттуда удаляются
        """
        wanted = set(files)
        for file in wanted:
            self._write(target / file, self.read(file))
        for stale in target.iterdir():
            if stale.is_file() and stale.name not in wanted:
                stale.unlink()

    def read(self, file: str) -> str:
        """
        Прочитать значение секрета
        """
        return (self.directory / file).read_text("utf-8").strip()

    @staticmethod
    def grant_writer(directory: Path, owner: int = FILES_OWNER) -> None:
        """
        Отдать каталог секретов пользователю сервисов, чтобы exporter работал без root

        Файлы остаются у root с режимом 0644: владелец каталога может заменить их
        переименованием, но не изменить на месте. Без прав root (в тестах) ничего не делает.
        """
        if not hasattr(os, "geteuid") or os.geteuid() != 0:
            return
        os.chown(directory, owner, owner)

    @staticmethod
    def _write(path: Path, value: str) -> None:
        """
        Записать файл целиком через временный файл, чтобы прерванный запуск не оставил обрывок
        """
        temporary = path.with_name(f".{path.name}.tmp")
        temporary.write_text(value, "utf-8")
        os.chmod(temporary, FILE_MODE)
        temporary.replace(path)
