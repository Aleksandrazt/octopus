"""
Каталог архивов и установщиков: список, скачивание, загрузка и удаление файлов
"""

import asyncio
import os
import re
import shutil
import tempfile
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from pathlib import Path
from typing import Final

from services.common.backup_format.crypto import MAGIC
from services.common.backup_format.storage import BackupStorage

ARCHIVE_NAME: Final = re.compile(r"^octopus-export-\d{8}-\d{6}(?:-\d+)?\.cexp$")
INSTALLER_NAME: Final = re.compile(r"^octopus-installer-\d{8}-\d{6}-[0-9a-f]{4,40}(?:-\d+)?\.zip$")
BUSY_DELETE: Final = "Дождись конца текущего задания: оно может читать этот файл"
NOT_ARCHIVE: Final = "Файл не является архивом экспорта «Осьминога»"
# Архив несёт базы и файлы разделов (кадры, фото), но не фильмы трекера
DEFAULT_MAX_UPLOAD_BYTES: Final = 64 * 1024**3
# Столько места оставляем свободным, чтобы загрузка не остановила базу и другие сервисы
FREE_SPACE_RESERVE_BYTES: Final = 1024**3

# Брошенные временные файлы загрузки и сборки установщика старше суток удаляются при запуске
STALE_AGE: Final = timedelta(days=1)
UPLOAD_PREFIX: Final = ".upload-"
PARTIAL_SUFFIX: Final = ".part"
STALE_PATTERNS: Final = (
    f"{UPLOAD_PREFIX}*{PARTIAL_SUFFIX}",
    f"octopus-*{PARTIAL_SUFFIX}",
    ".installer-*",
)


class FileKind(StrEnum):
    """
    Что лежит в каталоге архивов
    """

    ARCHIVE = "archive"
    INSTALLER = "installer"


NAME_PATTERNS: Final[dict[FileKind, re.Pattern[str]]] = {
    FileKind.ARCHIVE: ARCHIVE_NAME,
    FileKind.INSTALLER: INSTALLER_NAME,
}


class StoredFileNotFoundError(Exception):
    """
    Файла с таким именем нет или имя не похоже на архив или установщик
    """


class FileBusyError(Exception):
    """
    Файл нельзя удалить, пока идёт задание: оно может его читать
    """


class UploadRejectedError(Exception):
    """
    Загруженный файл не является архивом экспорта «Осьминога»
    """


class UploadTooLargeError(UploadRejectedError):
    """
    Загруженный файл больше допустимого размера архива
    """


class NoSpaceError(UploadRejectedError):
    """
    На диске не хватает места для загружаемого архива
    """


@dataclass(frozen=True, slots=True)
class UploadLimit:
    """
    Сколько байт можно принять: предел размера архива и свободное место на диске
    """

    max_bytes: int
    free_bytes: int

    def check(self, size: int) -> None:
        """
        Остановить загрузку, как только принятый размер вышел за предел

        Raises:
            UploadTooLargeError: архив больше настроенного предела
            NoSpaceError: архив не помещается на диск с запасом
        """
        if size > self.max_bytes:
            raise UploadTooLargeError(f"Архив больше {self.max_bytes} байт")
        if size > self.free_bytes:
            raise NoSpaceError("На диске не хватает места для архива")


@dataclass(frozen=True, slots=True)
class StoredFile:
    """
    Файл в каталоге архивов
    """

    name: str
    kind: FileKind
    size: int
    modified: datetime


def file_kind(name: str) -> FileKind | None:
    """
    Вид файла по имени; чужие имена и пути не принимаются
    """
    return next((kind for kind, pattern in NAME_PATTERNS.items() if pattern.match(name)), None)


class ExportLibrary:
    """
    Архивы экспорта и установщики в одном каталоге

    Доступны только файлы с именами архивов и установщиков, поэтому через этот
    класс нельзя прочитать или удалить ничего другого.
    """

    def __init__(
        self,
        storage: BackupStorage,
        clock: Callable[[], datetime],
        busy: Callable[[], bool] = lambda: False,
        max_upload_bytes: int = DEFAULT_MAX_UPLOAD_BYTES,
    ) -> None:
        """
        Запомнить каталог архивов, часы для имён загруженных файлов, признак задания
        и предельный размер загрузки
        """
        self._storage = storage
        self._clock = clock
        self._busy = busy
        self._max_upload_bytes = max_upload_bytes

    @property
    def directory(self) -> Path:
        """
        Каталог архивов
        """
        return self._storage.directory

    def files(self) -> list[StoredFile]:
        """
        Архивы и установщики, сначала новые
        """
        if not self.directory.is_dir():
            return []
        found = (_describe(path) for path in self.directory.iterdir() if path.is_file())
        return sorted(
            (stored for stored in found if stored is not None),
            key=lambda stored: (stored.modified, stored.name),
            reverse=True,
        )

    def path(self, name: str, kind: FileKind | None = None) -> Path:
        """
        Путь существующего файла по имени; вид можно потребовать явно
        """
        found = file_kind(name)
        path = self.directory / name
        if found is None or (kind is not None and found is not kind) or not path.is_file():
            raise StoredFileNotFoundError(f"Нет файла {name}")
        return path

    def delete(self, name: str) -> None:
        """
        Удалить архив или установщик, если сейчас не идёт задание
        """
        path = self.path(name)
        if self._busy():
            raise FileBusyError(BUSY_DELETE)
        path.unlink(missing_ok=True)

    async def save_upload(self, filename: str, chunks: AsyncIterator[bytes]) -> StoredFile:
        """
        Сохранить загруженный архив, проверив по заголовку, что это архив «Осьминога»

        Имя архива сохраняется, если оно стандартное и свободно; иначе архив получает
        новое имя по времени загрузки. Файл пишется во временный .part со своим именем,
        поэтому одновременные загрузки не мешают друг другу; имя выбирается, когда файл
        записан целиком.
        """
        self.directory.mkdir(parents=True, exist_ok=True)
        handle, name = tempfile.mkstemp(
            dir=self.directory, prefix=UPLOAD_PREFIX, suffix=PARTIAL_SUFFIX
        )
        os.close(handle)
        partial = Path(name)
        try:
            await _receive(partial, chunks, self._upload_limit())
            free = file_kind(filename) is FileKind.ARCHIVE
            path = self.directory / filename if free else self._storage.new_path(self._clock())
            if free and path.exists():
                path = self._storage.new_path(self._clock())
            partial.replace(path)
        except BaseException:
            partial.unlink(missing_ok=True)
            raise
        return _stored(path, FileKind.ARCHIVE)

    def _upload_limit(self) -> UploadLimit:
        """
        Предел загрузки: настроенный размер и свободное место за вычетом запаса
        """
        free = shutil.disk_usage(self.directory).free - FREE_SPACE_RESERVE_BYTES
        return UploadLimit(self._max_upload_bytes, max(free, 0))

    def remove_stale(self) -> list[Path]:
        """
        Удалить брошенные временные файлы и папки старше суток и вернуть удалённое

        Они остаются, если сервис остановили посреди загрузки или сборки установщика.
        Свежие не трогаются: их может прямо сейчас писать разовая команда.
        """
        if not self.directory.is_dir():
            return []
        threshold = (self._clock() - STALE_AGE).timestamp()
        stale = [
            path
            for pattern in STALE_PATTERNS
            for path in self.directory.glob(pattern)
            if path.stat().st_mtime < threshold
        ]
        for path in stale:
            if path.is_dir():
                shutil.rmtree(path, ignore_errors=True)
            else:
                path.unlink(missing_ok=True)
        return stale


async def _receive(target: Path, chunks: AsyncIterator[bytes], limit: UploadLimit) -> None:
    """
    Записать тело запроса в файл, проверив заголовок архива по первым байтам и размер

    Чужой файл и слишком большой архив отклоняются сразу, а не после записи всего тела.
    """
    head = b""
    size = 0
    with target.open("wb") as output:
        async for chunk in chunks:
            if len(head) < len(MAGIC):
                head += chunk[: len(MAGIC) - len(head)]
                if not MAGIC.startswith(head):
                    raise UploadRejectedError(NOT_ARCHIVE)
            size += len(chunk)
            limit.check(size)
            # Запись на диск в потоке: загрузка в гигабайты не останавливает ответы сервиса
            await asyncio.to_thread(output.write, chunk)
    if head != MAGIC:
        raise UploadRejectedError(NOT_ARCHIVE)


def _describe(path: Path) -> StoredFile | None:
    """
    Описание файла каталога или None, если это не архив и не установщик
    """
    kind = file_kind(path.name)
    return _stored(path, kind) if kind is not None else None


def _stored(path: Path, kind: FileKind) -> StoredFile:
    """
    Описание файла известного вида: размер и время изменения
    """
    stat = path.stat()
    return StoredFile(path.name, kind, stat.st_size, datetime.fromtimestamp(stat.st_mtime, UTC))
