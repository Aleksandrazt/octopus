"""
Настройки экспортера из окружения контейнера exporter
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from services.common.backup_format.storage import BackupStorage
from services.common.backup_format.volumes import DEFAULT_VOLUMES_DIR, FILES_OWNER
from services.common.db.admin import AdminSettings, secrets_dir
from services.exporter.blocks import SecretsLayout
from services.exporter.library import DEFAULT_MAX_UPLOAD_BYTES

EXPORT_DIR_VARIABLE: Final = "EXPORT_DIR"
DEFAULT_EXPORT_DIR: Final = "/exports"
VOLUMES_DIR_VARIABLE: Final = "EXPORT_VOLUMES_DIR"
SERVICE_SECRETS_VARIABLE: Final = "EXPORT_SERVICE_SECRETS_DIR"
REPOSITORY_VARIABLE: Final = "EXPORT_REPOSITORY_DIR"
PASSPHRASE_VARIABLE: Final = "EXPORT_PASSPHRASE"
MAX_UPLOAD_VARIABLE: Final = "EXPORT_MAX_UPLOAD_BYTES"
ARCHIVE_PREFIX: Final = "octopus-export-"
ARCHIVE_SUFFIX: Final = ".cexp"
PASSPHRASE_PROMPT: Final = "Пароль архива: "
EMPTY_MESSAGE: Final = "В {directory} нет архивов экспорта"
MISSING_MESSAGE: Final = "Архива {name} нет в {directory}"
# Архивы экспорта не удаляются автоматически, поэтому лимит хранения не используется
UNUSED_KEEP: Final = 1


@dataclass(frozen=True, slots=True)
class ExporterSettings:
    """
    Где лежат архивы, секреты и тома файлов и как подключиться к базе
    """

    export_dir: Path
    secrets_dir: Path
    volumes_dir: Path
    admin: AdminSettings
    files_owner: int | None = FILES_OWNER
    service_secrets_dir: Path | None = None
    repository_dir: Path | None = None
    max_upload_bytes: int = DEFAULT_MAX_UPLOAD_BYTES

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "ExporterSettings":
        """
        Собрать настройки из переменных окружения
        """
        return cls(
            export_dir=Path(env.get(EXPORT_DIR_VARIABLE, DEFAULT_EXPORT_DIR)),
            secrets_dir=secrets_dir(),
            volumes_dir=Path(env.get(VOLUMES_DIR_VARIABLE, DEFAULT_VOLUMES_DIR)),
            admin=AdminSettings.from_env(env),
            service_secrets_dir=_optional_path(env, SERVICE_SECRETS_VARIABLE),
            repository_dir=_optional_path(env, REPOSITORY_VARIABLE),
            max_upload_bytes=_positive_int(env, MAX_UPLOAD_VARIABLE, DEFAULT_MAX_UPLOAD_BYTES),
        )

    @property
    def secrets(self) -> SecretsLayout:
        """
        Общие секреты стенда и копии сервисов
        """
        return SecretsLayout(self.secrets_dir, self.service_secrets_dir)

    def archive_storage(self) -> BackupStorage:
        """
        Каталог архивов экспорта; архивы не удаляются сами, поэтому лимит не используется
        """
        return BackupStorage(
            self.export_dir,
            UNUSED_KEEP,
            ARCHIVE_PREFIX,
            ARCHIVE_SUFFIX,
            EMPTY_MESSAGE,
            MISSING_MESSAGE,
        )

    def section_dir(self, name: str) -> Path:
        """
        Каталог, куда смонтирован том файлов раздела
        """
        return self.volumes_dir / name


def _optional_path(env: Mapping[str, str], name: str) -> Path | None:
    """
    Путь из переменной окружения; пустая переменная значит, что каталог не подключён
    """
    value = env.get(name, "").strip()
    return Path(value) if value else None


def _positive_int(env: Mapping[str, str], name: str, default: int) -> int:
    """
    Положительное целое из переменной окружения; пустая переменная — значение по умолчанию
    """
    value = int(env.get(name, "").strip() or default)
    if value <= 0:
        raise ValueError(f"{name} должен быть больше нуля")
    return value
