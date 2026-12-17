"""
Каталог с файлами копий: имена, список и удаление старых копий
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Final

PREFIX: Final = "conductor-"
SUFFIX: Final = ".cbak"
PARTIAL_SUFFIX: Final = ".part"
TIMESTAMP_FORMAT: Final = "%Y%m%d-%H%M%S"
TIMESTAMP_LENGTH: Final = len("20261231-235959")
STALE_PARTIAL_AGE: Final = timedelta(days=1)


class BackupNotFoundError(Exception):
    """
    Запрошенной копии нет в каталоге копий
    """


def _order(path: Path) -> tuple[str, int, str]:
    """
    Порядок копий: по времени в имени, затем по номеру копии той же секунды
    """
    stamp_end = len(PREFIX) + TIMESTAMP_LENGTH
    return path.name[:stamp_end], len(path.name), path.name


@dataclass(frozen=True, slots=True)
class BackupStorage:
    """
    Копии лежат в одном каталоге; имя содержит время создания, поэтому сортируется по нему
    """

    directory: Path
    keep: int

    def new_path(self, now: datetime) -> Path:
        """
        Путь новой копии; при совпадении секунды добавляется номер
        """
        stem = f"{PREFIX}{now.strftime(TIMESTAMP_FORMAT)}"
        path = self.directory / f"{stem}{SUFFIX}"
        number = 1
        while path.exists():
            number += 1
            path = self.directory / f"{stem}-{number}{SUFFIX}"
        return path

    @staticmethod
    def partial(path: Path) -> Path:
        """
        Файл, в который копия пишется до завершения; список копий его не видит
        """
        return path.with_name(path.name + PARTIAL_SUFFIX)

    def backups(self) -> list[Path]:
        """
        Готовые копии от старых к новым
        """
        if not self.directory.is_dir():
            return []
        return sorted(
            (path for path in self.directory.glob(f"{PREFIX}*{SUFFIX}") if path.is_file()),
            key=_order,
        )

    def prune(self, now: datetime) -> list[Path]:
        """
        Удалить копии сверх лимита и брошенные файлы .part и вернуть удалённое

        Свежий .part не трогается: его может прямо сейчас писать другой запуск.
        """
        backups = self.backups()
        stale = backups[: max(len(backups) - self.keep, 0)]
        threshold = (now - STALE_PARTIAL_AGE).timestamp()
        stale += [
            path
            for path in sorted(self.directory.glob(f"{PREFIX}*{SUFFIX}{PARTIAL_SUFFIX}"))
            if path.stat().st_mtime < threshold
        ]
        for path in stale:
            path.unlink(missing_ok=True)
        return stale

    def resolve(self, name: str) -> Path:
        """
        Найти копию по имени файла; путь вне каталога копий не принимается
        """
        if name == "latest":
            backups = self.backups()
            if not backups:
                raise BackupNotFoundError(f"В {self.directory} нет копий")
            return backups[-1]
        path = self.directory / Path(name).name
        if not path.is_file():
            raise BackupNotFoundError(f"Копии {path.name} нет в {self.directory}")
        return path
