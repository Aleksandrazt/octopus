"""
Настройки резервного копирования из окружения контейнера backup
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from services.db_init.config import AdminSettings, secrets_dir

BACKUP_DIR_VARIABLE: Final = "BACKUP_DIR"
DEFAULT_BACKUP_DIR: Final = "/backups"
KEEP_VARIABLE: Final = "BACKUP_KEEP"
DEFAULT_KEEP: Final = 14
VOLUMES_DIR_VARIABLE: Final = "BACKUP_VOLUMES_DIR"
DEFAULT_VOLUMES_DIR: Final = "/var/lib/octopus/volumes"
FILE_SECTIONS: Final = ("diary", "tracker", "publications", "museum", "roadmap")
FILES_OWNER: Final = 10001


class BackupConfigError(Exception):
    """
    Настройки резервного копирования неполны или неверны
    """


@dataclass(frozen=True, slots=True)
class BackupSettings:
    """
    Где лежат копии, сколько их хранить и какие тома копировать
    """

    backup_dir: Path
    keep: int
    secrets_dir: Path
    volumes_dir: Path
    admin: AdminSettings

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "BackupSettings":
        """
        Собрать настройки из переменных окружения
        """
        return cls(
            backup_dir=Path(env.get(BACKUP_DIR_VARIABLE, DEFAULT_BACKUP_DIR)),
            keep=_keep(env.get(KEEP_VARIABLE, "")),
            secrets_dir=secrets_dir(),
            volumes_dir=Path(env.get(VOLUMES_DIR_VARIABLE, DEFAULT_VOLUMES_DIR)),
            admin=AdminSettings.from_env(env),
        )

    def section_dir(self, name: str) -> Path:
        """
        Каталог, куда смонтирован том файлов раздела
        """
        return self.volumes_dir / name


def _keep(raw: str) -> int:
    """
    Сколько последних копий хранить; пустое значение — по умолчанию
    """
    if not raw.strip():
        return DEFAULT_KEEP
    try:
        keep = int(raw)
    except ValueError as error:
        raise BackupConfigError(
            f"{KEEP_VARIABLE}: ожидается целое число, получено {raw!r}"
        ) from error
    if keep < 1:
        raise BackupConfigError(f"{KEEP_VARIABLE}: нужно хранить хотя бы одну копию")
    return keep
